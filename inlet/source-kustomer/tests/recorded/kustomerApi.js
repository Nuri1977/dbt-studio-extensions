'use strict';
// Recorded Kustomer REST API (v1) for the tests, written by hand from
// Kustomer's own API reference (developer.kustomer.com) in the shape it
// documents; NOT captured from a real account.
//
// https://<org>.api.kustomerapp.com/v1, signed in with "Authorization: Bearer
// <API key>". Answers are JSON:API-style: { data: [{ type, id, attributes,
// relationships, links }], meta: { page, pageSize, total?, totalPages? },
// links: { self, first, prev, next } }, with links.next a path (null on the
// last page). Lists page with page (from 1) and pageSize. GET /v1/customers
// takes filter={"updatedAt":{"gte":..,"lt":..}} and sort=updatedAt, and, like
// search, returns only the first 10,000 matches (a page past that is a 400
// badparam on page). POST /v1/customers/search takes { queryContext, and:
// [{ <object>_updated_at: { gte | lt } }] } and returns conversations or
// messages for those contexts. Errors as { errors: [{ status, code, title,
// detail, source }] }, and one 429 on the way.

const ORG = 'rosetta-test';
const ORIGIN = `https://${ORG}.api.kustomerapp.com`;
const API_KEY = 'sample-key-for-kustomer-tests';
const ORG_ID = '5f0000000000000000000001';
const HOUR = 3600 * 1000;
const MINUTE = 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

const ts = (t) => new Date(t).toISOString();
const oid = (kind, k) => `${kind}${k.toString(16).padStart(20, '0')}`;
const customerId = (k) => oid('c0c0', k);
const conversationId = (k) => oid('c0a0', k);
const userId = (k) => oid('a5e0', k);
const teamId = (k) => oid('7ea0', k);
const companyId = (k) => oid('c0e0', k);
const fail = (status, code, title, extra = {}) => ({ status, json: { errors: [{ status, code, title, ...extra }] } });
const rel = (type, id) => ({ data: id ? { type, id } : null });

const createKustomerApi = () => {
  let data;
  let calls = 0;

  const customer = (k, updated) => ({
    type: 'customer',
    id: customerId(k),
    attributes: {
      name: `Customer ${k}`,
      displayName: `Customer ${k}`,
      externalId: k % 4 ? `crm-${k}` : null,
      emails: [{ email: `customer${k}@example.com`, verified: k % 2 === 0, type: 'home' }],
      phones: k % 3 ? [{ phone: `+1555000${String(k).padStart(4, '0')}`, verified: false, type: 'mobile' }] : [],
      socials: [],
      externalIds: [],
      locale: k % 5 ? 'en_US' : 'de_DE',
      timeZone: 'America/New_York',
      tags: k % 7 === 0 ? ['5f7a00000000000000000001'] : [],
      sentiment: { polarity: k % 3 - 1, confidence: 0.8 },
      conversationCounts: { open: k % 3, snoozed: 0, done: 2, all: 2 + (k % 3) },
      custom: k % 2 ? { tierStr: ['gold', 'silver', 'bronze'][k % 3], seatsNum: 5 + k } : {},
      lastActivityAt: ts(updated - 30 * MINUTE),
      lastSeenAt: ts(updated - HOUR),
      createdAt: ts(updated - 20 * DAY),
      updatedAt: ts(updated),
      modifiedAt: ts(updated - MINUTE),
      rev: 3,
    },
    relationships: { org: rel('org', ORG_ID), company: rel('company', k % 4 === 0 ? companyId(k % 120) : null) },
    links: { self: `/v1/customers/${customerId(k)}` },
  });

  const conversation = (k, updated, status = ['open', 'snoozed', 'done'][k % 3]) => ({
    type: 'conversation',
    id: conversationId(k),
    attributes: {
      name: `Question ${k}`,
      channels: [['email'], ['chat'], ['sms', 'email']][k % 3],
      status,
      priority: 1 + (k % 5),
      direction: k % 4 ? 'in' : 'out',
      messageCount: 2 + (k % 4),
      outboundMessageCount: 1 + (k % 2),
      noteCount: k % 3,
      satisfaction: k % 6 === 0 ? 5 : 0,
      sentiment: { polarity: 0, confidence: 0.5 },
      tags: k % 5 === 0 ? ['5f7a00000000000000000002'] : [],
      suggestedTags: [],
      assignedUsers: [userId(k % 14)],
      assignedTeams: [teamId(k % 4)],
      queue: { id: oid('9e0e', k % 5) },
      externalId: null,
      firstResponse: k % 2 ? { createdAt: ts(updated - 2 * HOUR), time: 600, businessTime: 600 } : null,
      lastMessageIn: { sentAt: ts(updated - 3 * HOUR), channel: 'email' },
      custom: k % 3 === 0 ? { orderNumberStr: `A-${1000 + k}` } : {},
      endedAt: status === 'done' ? ts(updated - MINUTE) : null,
      createdAt: ts(updated - 5 * DAY),
      updatedAt: ts(updated),
      modifiedAt: ts(updated - 2 * MINUTE),
      rev: 5,
    },
    relationships: { org: rel('org', ORG_ID), customer: rel('customer', customerId(k % 1300)), messages: { links: { self: `/v1/conversations/${conversationId(k)}/messages` } } },
    links: { self: `/v1/conversations/${conversationId(k)}` },
  });

  const message = (k, updated) => ({
    type: 'message',
    id: oid('e0e0', k),
    attributes: {
      channel: ['email', 'chat', 'sms'][k % 3],
      app: ['postmark', 'chat', 'twilio'][k % 3],
      direction: k % 2 ? 'out' : 'in',
      status: k % 2 ? 'sent' : 'received',
      subject: k % 3 === 0 ? `Re: Question ${Math.floor(k / 2)}` : null,
      preview: `Message text ${k}`,
      auto: k % 10 === 0,
      size: 100 + k,
      sentAt: ts(updated - 5 * MINUTE),
      createdAt: ts(updated - 4 * MINUTE),
      updatedAt: ts(updated),
      modifiedAt: ts(updated),
    },
    relationships: {
      org: rel('org', ORG_ID),
      conversation: rel('conversation', conversationId(Math.floor(k / 2))),
      customer: rel('customer', customerId(Math.floor(k / 2) % 1300)),
      createdBy: rel('user', k % 2 ? userId(k % 14) : null),
    },
    links: { self: `/v1/messages/${oid('e0e0', k)}` },
  });

  const build = () => {
    // Customers: 1,300, one an hour from 2025 (the 40 others last changed
    // in 2024).
    const customers = [
      ...Array.from({ length: 40 }, (_, k) => customer(1300 + k, T0 - (60 - k) * DAY)),
      ...Array.from({ length: 1300 }, (_, k) => customer(k, T0 + k * HOUR + 7 * MINUTE)),
    ];
    // Conversations: 900, one an hour; 25 more changed in 2024.
    const conversations = [
      ...Array.from({ length: 25 }, (_, k) => conversation(900 + k, T0 - (30 - k) * DAY)),
      ...Array.from({ length: 900 }, (_, k) => conversation(k, T0 + k * HOUR + 13 * MINUTE)),
    ];
    // Messages: 1,800, one every half hour; 50 more in 2024.
    const messages = [
      ...Array.from({ length: 50 }, (_, k) => message(1800 + k, T0 - (40 - (k % 20)) * DAY)),
      ...Array.from({ length: 1800 }, (_, k) => message(k, T0 + k * 30 * MINUTE + 3 * MINUTE)),
    ];
    const notes = Array.from({ length: 230 }, (_, k) => ({
      type: 'note',
      id: oid('a0a0', k),
      attributes: { body: `Internal note ${k}`, userMentions: k % 9 === 0 ? [{ user: userId(1) }] : [], createdAt: ts(T0 + k * 3 * HOUR), updatedAt: ts(T0 + k * 3 * HOUR + MINUTE), modifiedAt: ts(T0 + k * 3 * HOUR + MINUTE) },
      relationships: { org: rel('org', ORG_ID), conversation: rel('conversation', conversationId(k % 900)), customer: rel('customer', customerId(k % 900)), createdBy: rel('user', userId(k % 14)) },
    }));
    const companies = Array.from({ length: 120 }, (_, k) => ({
      type: 'company',
      id: companyId(k),
      attributes: { name: `Company ${k}`, externalId: `acct-${k}`, domains: [`company${k}.example.com`], emails: [], phones: [], urls: [], locations: [], tags: [], custom: { tierStr: k % 2 ? 'gold' : 'silver' }, createdAt: ts(T0 - (200 - k) * DAY), updatedAt: ts(T0 + k * DAY), modifiedAt: ts(T0 + k * DAY) },
      relationships: { org: rel('org', ORG_ID) },
    }));
    const users = Array.from({ length: 14 }, (_, k) => ({
      type: 'user',
      id: userId(k),
      attributes: { name: `Agent ${k}`, displayName: `Agent ${k}`, email: `agent${k}@example.com`, userType: k === 13 ? 'machine' : 'user', roleGroups: [oid('7070', k % 2)], roles: ['org.user'], avatarUrl: null, createdAt: ts(T0 - (400 - k) * DAY), updatedAt: ts(T0 + k * DAY) },
      relationships: { org: rel('org', ORG_ID) },
    }));
    const teams = Array.from({ length: 4 }, (_, k) => ({
      type: 'team',
      id: teamId(k),
      attributes: { name: ['support', 'billing', 'vip', 'escalations'][k], displayName: ['Support', 'Billing', 'VIP', 'Escalations'][k], icon: 'people', members: users.filter((u, i) => i % 4 === k).map((u) => u.id), createdAt: ts(T0 - 300 * DAY), updatedAt: ts(T0 - (100 - k) * DAY), modifiedAt: ts(T0 - (100 - k) * DAY) },
      relationships: { org: rel('org', ORG_ID) },
    }));
    const queues = Array.from({ length: 5 }, (_, k) => ({ type: 'queue', id: oid('9e0e', k), attributes: { name: `queue-${k}`, displayName: `Queue ${k}`, description: k ? `Queue number ${k}` : 'Default queue', priority: k + 1, enabled: k !== 4, createdAt: ts(T0 - 250 * DAY), updatedAt: ts(T0 - (50 - k) * DAY) } }));
    const klasses = ['ecomm-order', 'subscription', 'shipment'].map((name, k) => ({ type: 'klass', id: oid('4a55', k), attributes: { name, displayName: name.replace('-', ' '), description: null, icon: 'box', attributes: { statusStr: { displayName: 'Status', type: 'string' } }, createdAt: ts(T0 - 500 * DAY), updatedAt: ts(T0 - (10 - k) * DAY) } }));
    data = { customers, conversations, messages, notes, companies, users, teams, queues, klasses };
  };
  build();

  const pageOf = (req, rows, path, { max = 100, window = false, totals = true } = {}) => {
    const size = Math.min(Number(req.query.get('pageSize') || 100), max);
    const page = Number(req.query.get('page') || 1);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(size) || size < 1) return fail(400, 'badparam', 'Bad Parameter', { source: { parameter: 'page' } });
    if (window && (page - 1) * size >= 10000) return fail(400, 'badparam', 'Bad Parameter', { detail: 'page must be 1 to ' + Math.min(999, Math.floor(10000 / size)), source: { parameter: 'page' } });
    const reachable = window ? rows.slice(0, 10000) : rows;
    const out = reachable.slice((page - 1) * size, page * size);
    const last = page * size >= reachable.length;
    const link = (n) => `/v1${path}?page=${n}&pageSize=${size}`;
    const meta = { pageSize: size, page };
    if (totals) Object.assign(meta, { total: rows.length, totalPages: Math.ceil(rows.length / size) });
    return { json: { meta, data: out, links: { self: link(page), first: link(1), prev: page > 1 ? link(page - 1) : null, next: last ? null : link(page + 1) } } };
  };

  const between = (rows, gte, lt, at = (r) => r.attributes.updatedAt) => rows.filter((r) => (gte === undefined || Date.parse(at(r)) >= Date.parse(gte)) && (lt === undefined || Date.parse(at(r)) < Date.parse(lt)));

  const search = (req) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const context = body.queryContext || 'customer';
    const field = { conversation: 'conversation_updated_at', message: 'message_updated_at', customer: 'customer_updated_at' }[context];
    const rows = { conversation: data.conversations, message: data.messages, customer: data.customers }[context];
    if (!rows) return fail(400, 'badparam', 'Bad Parameter', { detail: `queryContext ${context} is not supported here`, source: { parameter: 'queryContext' } });
    let gte;
    let lt;
    for (const criterion of body.and || []) {
      const [name, ops] = Object.entries(criterion)[0] || [];
      if (name !== field) return fail(400, 'badparam', 'Bad Parameter', { detail: `unknown attribute ${name}`, source: { pointer: '/and' } });
      for (const [op, v] of Object.entries(ops)) {
        if (Number.isNaN(Date.parse(v))) return fail(400, 'badparam', 'Bad Parameter', { detail: `${name} ${op} is not a date`, source: { pointer: '/and' } });
        if (op === 'gte') gte = v;
        else if (op === 'lt') lt = v;
        else return fail(400, 'badparam', 'Bad Parameter', { detail: `operator ${op} is not used in these tests`, source: { pointer: '/and' } });
      }
    }
    if (body.sort) return fail(400, 'badparam', 'Bad Parameter', { detail: 'only customer attributes are sortable', source: { pointer: '/sort' } });
    // The search index keeps no useful order for other contexts.
    const found = between(rows, gte, lt).slice().sort((a, b) => (a.id < b.id ? 1 : -1));
    return pageOf(req, found, '/customers/search', { max: 500, window: true });
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${API_KEY}`) return fail(401, 'unauthorized', 'Unauthorized');
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'x-ratelimit-limit': '2000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' }, json: { errors: [{ status: 429, code: 'too_many_requests', title: 'Too Many Requests' }] } };
    const p = req.path.replace(/^\/v1/, '');
    if (req.method === 'POST' && p === '/customers/search') return search(req);
    if (req.method !== 'GET') return fail(405, 'method_not_allowed', 'Method Not Allowed');
    if (p === '/users/current') return { json: { data: { ...data.users[0], attributes: { ...data.users[0].attributes, name: 'Alex Mercer', email: 'alex.mercer@example.com' } } } };
    if (p === '/customers') {
      let rows = data.customers;
      if (req.query.has('filter')) {
        let filter;
        try {
          filter = JSON.parse(req.query.get('filter'));
        } catch (e) {
          return fail(400, 'badparam', 'Bad Parameter', { detail: 'filter is not JSON', source: { parameter: 'filter' } });
        }
        for (const key of Object.keys(filter)) if (!['createdAt', 'updatedAt'].includes(key)) return fail(400, 'badparam', 'Bad Parameter', { detail: `cannot filter on ${key}`, source: { parameter: 'filter' } });
        if (filter.updatedAt) rows = between(rows, filter.updatedAt.gte, filter.updatedAt.lt);
      }
      const sort = req.query.get('sort') || '-createdAt';
      if (!['createdAt', '-createdAt', 'updatedAt', '-updatedAt'].includes(sort)) return fail(400, 'badparam', 'Bad Parameter', { source: { parameter: 'sort' } });
      const field = sort.replace('-', '');
      rows = rows.slice().sort((a, b) => (a.attributes[field] < b.attributes[field] ? -1 : a.attributes[field] > b.attributes[field] ? 1 : a.id < b.id ? -1 : 1));
      if (sort.startsWith('-')) rows.reverse();
      return pageOf(req, rows, '/customers', { max: 1000, window: true });
    }
    if (p === '/notes') return pageOf(req, data.notes, '/notes');
    if (p === '/companies') return pageOf(req, data.companies, '/companies');
    if (p === '/users') return pageOf(req, data.users, '/users', { max: 500, totals: false });
    if (p === '/teams') return pageOf(req, data.teams, '/teams', { max: 500, totals: false });
    if (p === '/routing/queues') return pageOf(req, data.queues, '/routing/queues');
    if (p === '/klasses') return pageOf(req, data.klasses, '/klasses');
    return fail(404, 'not_found', 'Not Found');
  };

  return {
    apiKey: API_KEY,
    org: ORG,
    handler,
    // A new customer and one changed; a new conversation and one closed;
    // three new messages; a new note and a new user.
    advance: () => {
      const now = Date.now();
      data.customers.push(customer(1400, now - 2 * HOUR));
      const changed = data.customers.find((c) => c.id === customerId(10));
      Object.assign(changed.attributes, { name: 'Customer 10 (renamed)', updatedAt: ts(now - HOUR), modifiedAt: ts(now - HOUR) });
      data.conversations.push(conversation(1000, now - 3 * HOUR, 'open'));
      const done = data.conversations.findIndex((c) => c.id === conversationId(30));
      data.conversations[done] = conversation(30, now - HOUR, 'done');
      for (let k = 0; k < 3; k += 1) data.messages.push(message(2000 + k, now - (3 - k) * HOUR));
      data.notes.push({ ...data.notes[0], id: oid('a0a0', 999), attributes: { ...data.notes[0].attributes, body: 'A new note' } });
      data.users.push({ ...data.users[1], id: userId(20), attributes: { ...data.users[1].attributes, name: 'Agent 20', email: 'agent20@example.com' } });
    },
  };
};

module.exports = { createKustomerApi, ORIGIN };
