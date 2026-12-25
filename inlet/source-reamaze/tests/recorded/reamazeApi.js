'use strict';
// Recorded Re:amaze API v1 for the tests, written by hand in the shape of
// Re:amaze's API reference (www.reamaze.com/api); NOT captured from a real
// brand. Every name in it is made up.
//
// Basic sign-in with the login email and API token. Lists are
// { page_size, page_count, total_count, <records> }, 30 a page. Conversations
// and messages take start_date. Times are ISO text. One 429 on the way.

const ORIGIN = 'https://acme.reamaze.io';
const EMAIL = 'owner@acme.example';
const TOKEN = 'reamaze_recorded_token';
const HOUR = 3600000;

const createReamazeApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const conversations = [];
  const messages = [];
  const addConversation = (k, t = T0 + k * HOUR) => {
    const slug = `question-${k}`;
    conversations.push({ slug, subject: `Question ${k}`, status: k % 3 ? 1 : 0, message_count: 2, category: { name: 'Support', slug: 'support', email: 'support@acme.example', channel: k % 2 ? 1 : 6 }, author: { id: 300 + k, name: `Customer ${k}`, email: `c${k}@mail.example` }, assignee: k % 4 ? { name: 'Agent 1', email: 'agent1@help.example' } : null, tag_list: k % 5 ? [] : ['refund'], data: { order: `A${k}` }, created_at: iso(t), updated_at: iso(t + 60000) });
    for (let i = 0; i < 2; i += 1) messages.push({ id: `m-${k}-${i}`, body: `Message ${i} on ${k}`, visibility: i ? 0 : 1, origin_id: null, conversation: { slug, subject: `Question ${k}` }, user: i ? { name: 'Agent 1', email: 'agent1@help.example', staff: true } : { name: `Customer ${k}`, email: `c${k}@mail.example`, staff: false }, created_at: iso(t + i * 30000) });
  };
  for (let k = 0; k < 45; k += 1) addConversation(k);
  const contacts = [];
  const addContact = (k) => contacts.push({ id: 300 + k, name: `Customer ${k}`, email: `c${k}@mail.example`, mobile: null, friendly_name: `Customer ${k}`, notes: [], data: { plan: 'pro' }, created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR) });
  for (let k = 0; k < 35; k += 1) addContact(k);
  const staff = [{ id: 1, name: 'Agent 1', email: 'agent1@help.example' }, { id: 2, name: 'Agent 2', email: 'agent2@help.example' }];
  const channels = [{ name: 'Support', slug: 'support', channel: 1, email: 'support@acme.example' }, { name: 'Chat', slug: 'chat', channel: 6, email: null }];

  const list = (key, rows, req) => {
    const n = Number(req.query.get('page') || 1);
    return { json: { page_size: 30, page_count: Math.max(1, Math.ceil(rows.length / 30)), total_count: rows.length, [key]: rows.slice((n - 1) * 30, n * 30) } };
  };
  const since = (rows, field, req) => {
    const from = Date.parse(req.query.get('start_date') || '1970-01-01');
    return rows.filter((r) => Date.parse(r[field]) >= from);
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64')}`) return { status: 401, json: { error: 'Invalid credentials' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Rate limit exceeded' } };
    const p = req.path.replace('/api/v1', '');
    if (p === '/conversations') {
      if (req.query.get('filter') !== 'all' || req.query.get('sort') !== 'changed') return { status: 400, json: { error: 'expected filter=all and sort=changed' } };
      return list('conversations', since(conversations, 'updated_at', req).sort((a, b) => a.updated_at.localeCompare(b.updated_at)), req);
    }
    if (p === '/messages') return list('messages', since(messages, 'created_at', req), req);
    if (p === '/contacts') return list('contacts', contacts, req);
    if (p === '/staff') return { json: { staff } };
    if (p === '/channels') return { json: { channels } };
    return { status: 404, json: { error: 'Not found' } };
  };
  return { email: EMAIL, token: TOKEN, handler, advance: () => { addConversation(45, Date.now() - 120000); addContact(35); } };
};

module.exports = { createReamazeApi, ORIGIN };
