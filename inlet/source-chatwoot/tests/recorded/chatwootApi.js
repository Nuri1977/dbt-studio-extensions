'use strict';
// Recorded Chatwoot Application API for the tests, written by hand in the
// shape of Chatwoot's API reference (developers.chatwoot.com); NOT captured
// from a real account. Every name in it is made up.
//
// api_access_token header. Agents and teams answer a plain list, inboxes
// { payload }, contacts { meta, payload } 15 a page, conversations
// { data: { meta, payload } } 25 a page, messages { meta, payload } 20 at a
// time, oldest first, older ones with before=<message id>. Times are Unix
// seconds. Errors are { error }; one 429 on the way.

const ORIGIN = 'https://chat.example.org';
const TOKEN = 'chatwoot_recorded_token';
const HOUR = 3600;

const createChatwootApi = () => {
  let calls = 0;
  const T0 = Math.floor(Date.now() / 1000) - 30 * 24 * HOUR;
  const agents = [1, 2, 3].map((k) => ({ id: k, account_id: 7, name: `Agent ${k}`, available_name: `Agent ${k}`, email: `agent${k}@help.example`, role: k === 1 ? 'administrator' : 'agent', availability_status: 'online', auto_offline: true, confirmed: true, thumbnail: '' }));
  const teams = [1, 2].map((k) => ({ id: k, account_id: 7, name: ['Billing', 'Tech'][k - 1], description: '', allow_auto_assign: true, is_member: true }));
  const inboxes = [1, 2].map((k) => ({ id: k, name: ['Website', 'Email'][k - 1], channel_type: k === 1 ? 'Channel::WebWidget' : 'Channel::Email', channel_id: k, greeting_enabled: false, working_hours_enabled: false, enable_auto_assignment: true, website_url: k === 1 ? 'https://acme.example' : null, phone_number: null }));
  const contacts = [];
  const addContact = (k) => contacts.push({ id: 100 + k, name: `Contact ${k}`, email: `c${k}@mail.example`, phone_number: null, identifier: null, availability_status: 'offline', thumbnail: '', custom_attributes: k % 4 ? {} : { plan: 'pro' }, additional_attributes: { city: 'Skopje' }, last_activity_at: T0 + k * HOUR, created_at: T0 + k * HOUR });
  for (let k = 0; k < 40; k += 1) addContact(k);
  const conversations = [];
  const messages = {};
  let mid = 1;
  const addConversation = (k) => {
    const id = 500 + k;
    conversations.unshift({ id, account_id: 7, inbox_id: 1 + (k % 2), status: k % 3 ? 'resolved' : 'open', priority: null, unread_count: k % 2, labels: k % 5 ? [] : ['refund'], custom_attributes: {}, additional_attributes: { browser: { browser_name: 'Firefox' } }, meta: { sender: { id: 100 + (k % 40) }, assignee: k % 4 ? { id: 2 } : null, team: { id: 1 } }, first_reply_created_at: T0 + k * HOUR + 300, waiting_since: 0, last_activity_at: T0 + k * HOUR + 600, created_at: T0 + k * HOUR });
    const n = k === 0 ? 45 : 2;
    messages[id] = Array.from({ length: n }, (_, i) => ({ id: mid++, conversation_id: id, inbox_id: 1, content: `Message ${i} of ${k}`, message_type: i % 2, content_type: 'text', private: false, status: 'sent', source_id: null, sender_type: i % 2 ? 'User' : 'Contact', sender: { id: i % 2 ? 2 : 100 + (k % 40) }, attachments: [], created_at: T0 + k * HOUR + i }));
  };
  for (let k = 0; k < 60; k += 1) addConversation(k);

  const handler = (req) => {
    if (req.headers.api_access_token !== TOKEN) return { status: 401, json: { error: 'You need to sign in or sign up before continuing.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    if (req.path === '/api/v1/profile') return { json: { id: 1, name: 'Agent 1', email: 'agent1@help.example', accounts: [{ id: 7, name: 'Acme' }] } };
    const p = req.path.replace('/api/v1/accounts/7', '');
    if (p === req.path) return { status: 401, json: { error: 'You are not authorized to access this account' } };
    const page = Number(req.query.get('page') || 1);
    if (p === '/agents') return { json: agents };
    if (p === '/teams') return { json: teams };
    if (p === '/inboxes') return { json: { payload: inboxes } };
    if (p === '/contacts') return { json: { meta: { count: contacts.length, current_page: page }, payload: contacts.slice((page - 1) * 15, page * 15) } };
    if (p === '/conversations') {
      if (req.query.get('status') !== 'all') return { status: 400, json: { error: 'bad status' } };
      return { json: { data: { meta: { all_count: conversations.length }, payload: conversations.slice((page - 1) * 25, page * 25) } } };
    }
    const m = p.match(/^\/conversations\/(\d+)\/messages$/);
    if (m && messages[m[1]]) {
      const before = Number(req.query.get('before') || Infinity);
      return { json: { meta: {}, payload: messages[m[1]].filter((x) => x.id < before).slice(-20) } };
    }
    return { status: 404, json: { error: 'Resource could not be found' } };
  };
  return { token: TOKEN, handler, advance: () => { addContact(40); addConversation(60); } };
};

module.exports = { createChatwootApi, ORIGIN };
