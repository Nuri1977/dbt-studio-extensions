'use strict';
// Recorded Front Core API for the tests: conversations, their messages,
// contacts, accounts, events, inboxes, teammates, teams and tags in the shape
// of Front's API reference, served the way the endpoints answer: { _links,
// _pagination: { next }, _results } with the next page as a full link that
// carries a page_token, limit (at most 100, 15 for events), conversations
// most recently updated first, messages sorted by created_at, contacts
// filtered by q[updated_after] and events by q[after], times as seconds with
// three decimals, a bearer API token, and one 429 with Retry-After. Not
// captured from a real account.

const TOKEN = 'recorded-front-token';
const ORIGIN = 'https://api2.frontapp.com';
const T0 = Date.parse('2025-01-01T00:00:00Z') / 1000;
const HOUR = 3600;
const sec = (s) => Math.round(s * 1000) / 1000;

const teammate = (k) => ({ _links: { self: `${ORIGIN}/teammates/tea_${k}` }, id: `tea_${k}`, email: `agent${k}@rosetta.example`, username: `agent${k}`, first_name: 'Agent', last_name: String(k), is_admin: k === 0, is_available: k % 3 !== 0, is_blocked: k === 11, type: k === 10 ? 'api' : 'user', custom_fields: { Region: k % 2 ? 'EU' : 'US' } });
const tag = (k) => ({ _links: { self: `${ORIGIN}/tags/tag_${k}` }, id: `tag_${k}`, name: `tag-${k}`, description: k % 5 ? null : 'Escalate', highlight: k % 3 ? null : 'red', is_private: false, is_visible_in_conversation_lists: true, created_at: sec(T0 - 90 * 24 * HOUR + k * HOUR), updated_at: sec(T0 - 30 * 24 * HOUR + k * HOUR) });
const message = (n, conversationId, created, inbound) => ({
  _links: { self: `${ORIGIN}/messages/msg_${n}`, related: { conversation: `${ORIGIN}/conversations/${conversationId}` } },
  id: `msg_${n}`, type: 'email', is_inbound: inbound, draft_mode: null, error_type: null, version: null, created_at: sec(created), subject: `Order question ${conversationId}`,
  blurb: inbound ? 'Hello, where is my order?' : 'It ships tomorrow.', author: inbound ? null : teammate(n % 12),
  recipients: inbound ? [{ _links: {}, name: 'Customer', handle: `customer@example.com`, role: 'from' }, { _links: {}, name: null, handle: 'support@rosetta.example', role: 'to' }] : [{ _links: {}, name: null, handle: 'support@rosetta.example', role: 'from' }, { _links: {}, name: 'Customer', handle: 'customer@example.com', role: 'to' }],
  body: inbound ? '<p>Hello, where is my order?</p>' : '<p>It ships tomorrow.</p>', text: inbound ? 'Hello, where is my order?' : 'It ships tomorrow.',
  attachments: n % 13 ? [] : [{ id: `fil_${n}`, filename: 'invoice.pdf', url: `${ORIGIN}/download/fil_${n}`, content_type: 'application/pdf', size: 2048, metadata: { is_inline: false } }],
  signature: null, metadata: { rfc5322_message_id: `<msg-${n}@mail.example>` },
});
const contact = (i, updated) => ({
  _links: { self: `${ORIGIN}/contacts/crd_${i}`, related: {} }, id: `crd_${i}`, name: `Customer ${i}`, description: i % 10 ? null : '#vip', avatar_url: null, is_spammer: i % 97 === 0, links: [], is_private: false,
  handles: [{ handle: `customer${i}@example.com`, source: 'email' }].concat(i % 4 ? [] : [{ handle: `+3897000${String(i).padStart(4, '0')}`, source: 'phone' }]),
  lists: i % 3 ? [] : [{ _links: {}, id: `grp_${i % 5}`, name: `List ${i % 5}`, is_private: false }], custom_fields: { Plan: i % 2 ? 'pro' : 'free' },
  created_at: sec(T0 - 60 * 24 * HOUR + i * 2 * HOUR), updated_at: sec(updated || T0 - 60 * 24 * HOUR + i * 2 * HOUR + 600.25),
});

const createFrontApi = () => {
  let data;
  let calls = 0;
  let n = 0;
  const addConversation = (i, created, count) => {
    const id = `cnv_${i}`;
    const msgs = Array.from({ length: count }, (_, k) => message((n += 1), id, created + k * 900.5, k % 2 === 0));
    data.messages.set(id, msgs);
    const last = msgs[msgs.length - 1].created_at;
    const conv = {
      _links: { self: `${ORIGIN}/conversations/${id}` }, id, type: 'discussion', subject: `Order question ${id}`, status: ['assigned', 'unassigned', 'archived'][i % 3], status_id: `sts_${i % 3}`, status_category: ['open', 'waiting', 'resolved'][i % 3], ticket_ids: [`TICKET-${i}`],
      assignee: i % 3 === 1 ? null : teammate(i % 12), recipient: { _links: {}, name: 'Customer', handle: `customer${i % 350}@example.com`, role: 'from' },
      tags: i % 4 ? [{ _links: {}, id: `tag_${i % 30}`, name: `tag-${i % 30}` }] : [], links: [], custom_fields: { Priority: i % 2 ? 'High' : 'Low' },
      created_at: sec(created), updated_at: sec(last + 1.5), waiting_since: i % 3 === 1 ? sec(last) : null, is_private: false, is_closed: i % 3 === 2, scheduled_reminders: [], metadata: { external_conversation_ids: [] },
    };
    data.conversations.push(conv);
    return conv;
  };
  const build = () => {
    n = 0;
    data = { conversations: [], messages: new Map() };
    // 100 conversations with 1 to 4 messages each; one long thread of 130.
    for (let i = 1; i <= 100; i += 1) addConversation(i, T0 + i * 5 * HOUR, i === 7 ? 130 : 1 + (i % 4));
    data.contacts = Array.from({ length: 350 }, (_, k) => contact(k + 1));
    data.accounts = Array.from({ length: 40 }, (_, k) => ({ _links: { self: `${ORIGIN}/accounts/acc_${k}` }, id: `acc_${k}`, name: `Company ${k}`, logo_url: null, description: k % 4 ? null : 'Key account', domains: [`company${k}.example`], external_id: `crm-${k}`, custom_fields: { Tier: ['Gold', 'Silver', 'Bronze'][k % 3] }, created_at: sec(T0 - 100 * 24 * HOUR + k * HOUR), updated_at: sec(T0 - 10 * 24 * HOUR + k * HOUR) }));
    data.events = Array.from({ length: 300 }, (_, k) => ({
      _links: { self: `${ORIGIN}/events/evt_${1000 + k}` }, id: `evt_${1000 + k}`, type: ['inbound', 'assign', 'tag', 'archive', 'outbound'][k % 5], emitted_at: sec(T0 + k * 7 * HOUR + 0.125),
      source: { _meta: { type: k % 5 === 0 ? 'inboxes' : 'teammate' }, data: k % 5 === 0 ? [{ id: 'inb_1' }] : { id: `tea_${k % 12}` } },
      target: k % 5 === 1 ? { _meta: { type: 'teammate' }, data: { id: `tea_${(k + 1) % 12}` } } : k % 5 === 2 ? { _meta: { type: 'tag' }, data: { id: `tag_${k % 30}` } } : k % 5 === 3 ? null : { _meta: { type: 'message' }, data: { id: `msg_${k + 1}` } },
      conversation: { id: `cnv_${1 + (k % 100)}`, subject: 'Order question', status: 'assigned' },
    }));
    data.inboxes = ['Support', 'Billing', 'Sales', 'Returns', 'Partners', 'Ana (personal)'].map((name, k) => ({ _links: { self: `${ORIGIN}/inboxes/inb_${k}` }, id: `inb_${k}`, name, is_private: k === 5, is_public: k !== 5, custom_fields: {} }));
    data.teammates = Array.from({ length: 12 }, (_, k) => teammate(k));
    data.teams = ['Support', 'Sales', 'Operations'].map((name, k) => ({ _links: { self: `${ORIGIN}/teams/tim_${k}` }, id: `tim_${k}`, name }));
    data.tags = Array.from({ length: 30 }, (_, k) => tag(k));
  };
  build();

  // A page in Front's shape; the next page is a full link with a page_token
  // (an offset in base64 here) and the same query.
  const page = (req, rows, max = 100, dflt = 50) => {
    const limit = Number(req.query.get('limit') || dflt);
    if (!(limit >= 1 && limit <= max)) return { status: 400, json: { _error: { status: 400, title: 'Bad request', message: `limit must be between 1 and ${max}` } } };
    const token = req.query.get('page_token');
    const from = token ? Number(Buffer.from(token, 'base64').toString().replace('offset:', '')) : 0;
    let next = null;
    if (from + limit < rows.length) {
      const q = new URLSearchParams(req.query);
      q.set('page_token', Buffer.from(`offset:${from + limit}`).toString('base64'));
      next = `${ORIGIN}${req.path}?${q}`;
    }
    return { json: { _pagination: { next }, _links: { self: `${ORIGIN}${req.path}` }, _results: rows.slice(from, from + limit) }, headers: { 'x-ratelimit-limit': '100', 'x-ratelimit-remaining': String(Math.max(0, 100 - calls)) } };
  };
  const whole = (req, rows) => ({ json: { _links: { self: `${ORIGIN}${req.path}` }, _results: rows } });
  const sorted = (rows, key, order) => rows.slice().sort((a, b) => (order === 'desc' ? -1 : 1) * (a[key] - b[key] || (a.id < b.id ? -1 : 1)));

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { _error: { status: 401, title: 'Unauthenticated', message: 'Invalid API token' } } };
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { _error: { status: 429, title: 'Too many requests', message: 'Rate limit exceeded. Please retry in 1000 milliseconds.' } } };
    const m = /^\/conversations\/(cnv_\w+)\/messages$/.exec(req.path);
    if (m) {
      const msgs = data.messages.get(m[1]);
      if (!msgs) return { status: 404, json: { _error: { status: 404, title: 'Not found', message: 'Unknown conversation' } } };
      // Newest first unless asked otherwise, as Front does.
      return page(req, sorted(msgs, 'created_at', req.query.get('sort_by') === 'created_at' ? req.query.get('sort_order') || 'desc' : 'desc'));
    }
    switch (req.path) {
      case '/me':
        return { json: { _links: { self: `${ORIGIN}/me` }, name: 'Rosetta', id: 'cmp_rosetta' } };
      case '/conversations':
        // Most recently updated first.
        return page(req, sorted(data.conversations, 'updated_at', 'desc'));
      case '/contacts': {
        const after = req.query.get('q[updated_after]');
        const key = req.query.get('sort_by') || 'created_at';
        const rows = data.contacts.filter((c) => after === null || c.updated_at > Number(after));
        return page(req, sorted(rows, key, req.query.get('sort_order') || 'asc'));
      }
      case '/accounts':
        return page(req, sorted(data.accounts, req.query.get('sort_by') || 'created_at', req.query.get('sort_order') || 'asc'));
      case '/events': {
        const after = req.query.get('q[after]');
        const rows = data.events.filter((e) => after === null || e.emitted_at > Number(after));
        return page(req, sorted(rows, 'emitted_at', req.query.get('sort_order') || 'desc'), 15, 15);
      }
      case '/inboxes':
        return whole(req, data.inboxes);
      case '/teammates':
        return whole(req, data.teammates);
      case '/teams':
        return whole(req, data.teams);
      case '/tags':
        return page(req, data.tags);
      default:
        return { status: 404, json: { _error: { status: 404, title: 'Not found', message: 'Unknown route' } } };
    }
  };

  return {
    token: TOKEN,
    handler,
    reset: build,
    // 4 new conversations with 2 messages each, a new message in 3 older
    // conversations, 3 new and 2 changed contacts, an account, 12 events and a tag.
    advance: () => {
      const now = Date.now() / 1000 - 600;
      for (let k = 1; k <= 4; k += 1) addConversation(100 + k, now + k * 10, 2);
      for (const i of [3, 30, 90]) {
        const conv = data.conversations[i - 1];
        const msg = message((n += 1), conv.id, now + 100 + i, true);
        data.messages.get(conv.id).push(msg);
        Object.assign(conv, { status: 'unassigned', updated_at: sec(msg.created_at + 1.5) });
      }
      for (let k = 1; k <= 3; k += 1) data.contacts.push(contact(350 + k, now + 200 + k));
      for (const i of [10, 20]) Object.assign(data.contacts[i - 1], { description: '#moved', updated_at: sec(now + 300 + i) });
      data.accounts.push({ ...data.accounts[0], id: 'acc_40', name: 'Company 40' });
      for (let k = 0; k < 12; k += 1) data.events.push({ ...data.events[k], id: `evt_${2000 + k}`, emitted_at: sec(now + 400 + k) });
      data.tags.push(tag(30));
    },
  };
};

module.exports = { createFrontApi, TOKEN };
