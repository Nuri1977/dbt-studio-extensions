'use strict';
// Recorded Crisp REST API v1 for the tests, written by hand in the shape of
// Crisp's API reference (docs.crisp.chat/references/rest-api/v1); NOT
// captured from a real website. Every name in it is made up.
//
// Basic sign-in with a plugin token and X-Crisp-Tier: plugin. Answers are
// { error, reason, data }. Conversations and profiles are paged by a number
// in the path, 20 a page; messages come 50 at a time, oldest first, older
// ones with timestamp_before. Times are in milliseconds. One 429 on the way.

const ORIGIN = 'https://api.crisp.chat';
const WEBSITE = '8c842203-7ed8-4e29-a608-7cf78a7d2fcc';
const ID = 'crisp_recorded_identifier';
const KEY = 'crisp_recorded_key';
const HOUR = 3600000;

const createCrispApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const ok = (data) => ({ json: { error: false, reason: 'resolved', data } });
  const operators = [1, 2].map((k) => ({ type: 'operator', details: { user_id: `op-${k}`, email: `agent${k}@help.example`, avatar: null, first_name: 'Agent', last_name: String(k), role: k === 1 ? 'owner' : 'member', title: 'Support', availability: 'online', has_token: false } }));
  const conversations = [];
  const messages = {};
  const addConversation = (k) => {
    const session = `session_${String(k).padStart(4, '0')}`;
    conversations.unshift({ session_id: session, website_id: WEBSITE, people_id: `p-${k}`, state: k % 4 ? 'resolved' : 'pending', status: k % 4 ? 2 : 0, is_verified: false, is_blocked: false, availability: 'offline', active: { now: false, last: T0 + k * HOUR }, last_message: `Thanks ${k}`, topic: null, unread: { operator: 0, visitor: k % 2 }, assigned: { user_id: 'op-1' }, meta: { nickname: `Visitor ${k}`, email: `v${k}@mail.example`, phone: null, segments: k % 3 ? [] : ['vip'] }, created_at: T0 + k * HOUR, updated_at: T0 + k * HOUR + 60000 });
    const n = k === 0 ? 70 : 3;
    messages[session] = Array.from({ length: n }, (_, i) => ({ session_id: session, website_id: WEBSITE, type: i === 1 && k === 5 ? 'file' : 'text', from: i % 2 ? 'operator' : 'user', origin: i % 2 ? 'chat' : 'urn:crisp.im:contact-form:0', content: i === 1 && k === 5 ? { name: 'invoice.pdf', url: 'https://files.example/invoice.pdf', type: 'application/pdf' } : `Message ${i} of ${k}`, read: 'chat', delivered: 'chat', stamped: true, fingerprint: k * 1000 + i, timestamp: T0 + k * HOUR + i * 1000, user: { user_id: i % 2 ? 'op-1' : `p-${k}`, nickname: i % 2 ? 'Agent 1' : `Visitor ${k}` } }));
  };
  for (let k = 0; k < 45; k += 1) addConversation(k);
  const people = [];
  const addPerson = (k) => people.push({ people_id: `p-${k}`, email: `v${k}@mail.example`, person: { nickname: `Visitor ${k}`, phone: null, geolocation: { country: 'MK', city: 'Skopje' } }, company: { name: k % 2 ? 'Acme' : null }, segments: k % 3 ? [] : ['vip'], active: T0 + k * HOUR, created_at: T0 + k * HOUR, updated_at: T0 + k * HOUR });
  for (let k = 0; k < 30; k += 1) addPerson(k);

  const page = (rows, n) => ok(rows.slice((n - 1) * 20, n * 20));
  const handler = (req) => {
    const auth = `Basic ${Buffer.from(`${ID}:${KEY}`).toString('base64')}`;
    if (req.headers.authorization !== auth || req.headers['x-crisp-tier'] !== 'plugin') return { status: 401, json: { error: true, reason: 'invalid_session', data: {} } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: true, reason: 'too_many_requests', data: {} } };
    const p = req.path.replace(`/v1/website/${WEBSITE}`, '');
    if (p === req.path) return { status: 404, json: { error: true, reason: 'website_not_found', data: {} } };
    if (p === '') return ok({ website_id: WEBSITE, name: 'Acme Help', domain: 'acme.example', logo: null });
    if (p === '/operators/list') return ok(operators);
    let m = p.match(/^\/conversations\/(\d+)$/);
    if (m) return page(conversations, Number(m[1]));
    m = p.match(/^\/people\/profiles\/(\d+)$/);
    if (m) return page(people, Number(m[1]));
    m = p.match(/^\/conversation\/([^/]+)\/messages$/);
    if (m && messages[m[1]]) {
      const before = Number(req.query.get('timestamp_before') || Infinity);
      const older = messages[m[1]].filter((x) => x.timestamp < before);
      return ok(older.slice(-50));
    }
    return { status: 404, json: { error: true, reason: 'not_found', data: {} } };
  };
  return { identifier: ID, key: KEY, website: WEBSITE, handler, advance: () => { addConversation(45); addPerson(30); } };
};

module.exports = { createCrispApi, ORIGIN };
