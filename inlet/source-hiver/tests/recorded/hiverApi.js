'use strict';
// Recorded Hiver API v1 for the tests, written by hand in the shape of Hiver's
// API reference (developer.hiverhq.com); NOT captured from a real account.
// Every name in it is made up. The reference shows the inbox object in full;
// the user, tag and conversation fields here are a best reading of it.
//
// Bearer API key. Lists are { results, pagination: { next_page } }, read with
// limit (10 to 100) and next_page. Times are Unix seconds. One 429.

const ORIGIN = 'https://api2.hiverhq.com';
const KEY = 'hiver_recorded_key';

const createHiverApi = () => {
  let calls = 0;
  const T0 = Math.floor(Date.now() / 1000) - 30 * 86400;
  const inboxes = [101, 102].map((id) => ({ id: String(id), display_name: id === 101 ? 'Customer Support' : 'Billing', channel_type: 'email', email: id === 101 ? 'support@acme.example' : 'billing@acme.example', inbox_type: 'user', is_authorised: true, source_user: { id: '12323', email: 'owner@acme.example' }, created_at: T0, updated_at: T0 }));
  const users = {};
  const tags = {};
  const conversations = { 101: [], 102: [] };
  for (const box of ['101', '102']) {
    users[box] = [1, 2, 3].map((k) => ({ id: `u${k}`, email: `agent${k}@help.example`, name: `Agent ${k}`, first_name: 'Agent', last_name: String(k), role: k === 1 ? 'admin' : 'member', status: 'active' }));
    tags[box] = [{ id: `${box}-t1`, name: 'urgent', color: '#ff0000', created_at: T0 }, { id: `${box}-t2`, name: 'refund', color: '#00ff00', created_at: T0 }];
  }
  const addConversation = (box, k) => conversations[box].push({ id: `${box}-c${k}`, subject: `Question ${k}`, status: k % 3 ? 'closed' : 'open', gmail_thread_id: `thread${box}${k}`, assignee: k % 2 ? { id: 'u1', email: 'agent1@help.example' } : null, tags: k % 4 ? [] : [{ id: `${box}-t1`, name: 'urgent' }], created_at: T0 + k * 600, updated_at: T0 + k * 600 + 60 });
  for (let k = 0; k < 150; k += 1) addConversation('101', k);
  for (let k = 0; k < 5; k += 1) addConversation('102', k);

  const list = (rows, req) => {
    const limit = Number(req.query.get('limit') || 10);
    if (limit < 10 || limit > 100) return { status: 400, json: { message: 'limit must be 10 to 100' } };
    const from = req.query.get('next_page') ? Number(Buffer.from(req.query.get('next_page'), 'base64').toString()) : 0;
    const next = from + limit < rows.length ? Buffer.from(String(from + limit)).toString('base64') : null;
    return { json: { results: rows.slice(from, from + limit), pagination: { next_page: next } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { message: 'Invalid or expired API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    const p = req.path.replace('/v1', '');
    if (p === '/inboxes') return list(inboxes, req);
    const m = p.match(/^\/inboxes\/(\d+)\/(users|tags|conversations)$/);
    if (m && users[m[1]]) return list({ users, tags, conversations }[m[2]][m[1]], req);
    return { status: 404, json: { message: 'Not found' } };
  };
  return { key: KEY, handler, advance: () => { addConversation('102', 5); } };
};

module.exports = { createHiverApi, ORIGIN };
