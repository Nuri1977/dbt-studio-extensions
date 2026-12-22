'use strict';
// Recorded Gorgias REST API for the tests: tickets, messages, customers,
// satisfaction surveys, events, users, teams, tags, views and integrations
// in the shape of Gorgias's API reference, served the way the list endpoints
// answer: { data, object, uri, meta: { next_cursor, prev_cursor } } with an
// opaque cursor and limit (at most 100), order_by as attribute:direction,
// created_datetime[gte] on events, times in UTC written without a zone and
// with microseconds, basic auth with the user's email and API key, and one
// 429 with Retry-After. Not captured from a real account.

const EMAIL = 'ana@rosetta.example';
const KEY = 'recorded-gorgias-key';
const DOMAIN = 'rosetta';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const MIN = 60000;
const HOUR = 60 * MIN;
// Gorgias's own format: '2025-01-01T00:00:00.000000', UTC without a zone.
const gt = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString().replace('Z', '000'));
const ms = (text) => Date.parse(`${text}Z`);

const ticket = (i, updated) => {
  const created = T0 + i * 3 * HOUR;
  const closed = i % 3 === 0;
  return {
    id: i, uri: `/api/tickets/${i}/`, external_id: i % 10 ? null : `RETURN#${i}`, status: closed ? 'closed' : 'open', priority: ['normal', 'high', 'low'][i % 3], channel: ['email', 'chat', 'phone', 'facebook'][i % 4], via: ['email', 'gorgias_chat', 'phone', 'facebook'][i % 4],
    from_agent: false, spam: i % 50 === 0, imported: false, language: i % 5 ? 'en' : 'fr', subject: `Where is order #${1000 + i}?`, is_unread: !closed,
    customer: { id: 5000 + (i % 280), email: `customer${i % 280}@example.com`, name: `Customer ${i % 280}`, firstname: 'Customer', lastname: String(i % 280) },
    assignee_user: i % 4 ? { id: 300 + (i % 14), email: `agent${i % 14}@rosetta.example`, name: `Agent ${i % 14}` } : null,
    assignee_team: i % 6 ? { id: 40 + (i % 4), name: `Team ${i % 4}` } : null,
    tags: i % 7 ? [{ id: 900 + (i % 25), name: `tag-${i % 25}`, decoration: { color: '#F58D86' } }] : [],
    custom_fields: { 12: { id: 12, field_id: 12, value: i % 2 ? 'Shipping' : 'Refund' } }, meta: {}, summary: i % 8 ? null : { content: 'The customer asks where the order is.', created_datetime: gt(created + HOUR), updated_datetime: gt(created + HOUR), triggered_by: 1 },
    satisfaction_survey: i % 9 ? null : { id: 7000 + i, score: 1 + (i % 5), ticket_id: i },
    created_datetime: gt(created), processed_datetime: gt(created), opened_datetime: gt(created + 10 * MIN), last_received_message_datetime: gt(created + 20 * MIN), last_message_datetime: gt(created + 40 * MIN),
    updated_datetime: gt(updated || created + 2 * HOUR + (i % 30) * MIN), closed_datetime: closed ? gt(created + 2 * HOUR) : null, snooze_datetime: null, trashed_datetime: null,
    reply_options: {}, messages: [],
  };
};
const message = (id, ticketId, created) => ({
  id, uri: `/api/tickets/${ticketId}/messages/${id}/`, message_id: `<msg-${id}@mail.example>`, ticket_id: ticketId, external_id: null, channel: 'email', via: 'email', source: { type: 'email', from: { address: 'customer@example.com' }, to: [{ address: 'support@rosetta.example' }] },
  sender: id % 2 ? { id: 5000 + (ticketId % 280), email: `customer${ticketId % 280}@example.com`, name: `Customer ${ticketId % 280}` } : { id: 300 + (ticketId % 14), email: `agent${ticketId % 14}@rosetta.example`, name: `Agent ${ticketId % 14}` },
  receiver: id % 2 ? { id: 300 + (ticketId % 14), email: `agent${ticketId % 14}@rosetta.example` } : { id: 5000 + (ticketId % 280), email: `customer${ticketId % 280}@example.com` },
  integration_id: 61, intents: [], rule_id: null, from_agent: id % 2 === 0, public: true, subject: `Re: Where is order #${1000 + ticketId}?`,
  body_text: id % 2 ? 'Hello, where is my order?' : 'It ships tomorrow.', body_html: id % 2 ? '<p>Hello, where is my order?</p>' : '<p>It ships tomorrow.</p>', stripped_text: id % 2 ? 'Hello, where is my order?' : 'It ships tomorrow.',
  attachments: id % 11 ? [] : [{ url: `https://files.example/${id}.pdf`, name: 'invoice.pdf', size: 2048, content_type: 'application/pdf' }], actions: null, imported: false, meta: null,
  created_datetime: gt(created), sent_datetime: gt(created + 1000), opened_datetime: null, failed_datetime: null, deleted_datetime: null, last_sending_error: null, is_retriable: false,
});
const customer = (i, updated) => {
  const created = T0 - 30 * 24 * HOUR + i * 4 * HOUR;
  return { id: 5000 + i, external_id: `shop-${i}`, email: `customer${i}@example.com`, name: `Customer ${i}`, firstname: 'Customer', lastname: String(i), language: 'en', timezone: 'UTC', note: i % 20 ? null : 'Wholesale buyer', channels: [{ id: 80000 + i, type: 'email', address: `customer${i}@example.com`, preferred: true }], meta: { segment: i % 2 ? 'retail' : 'b2b' }, data: null, created_datetime: gt(created), updated_datetime: gt(updated || created + 30 * MIN) };
};

const createGorgiasApi = () => {
  let data;
  let calls = 0;
  let nextMessage;
  const build = () => {
    const tickets = Array.from({ length: 640 }, (_, k) => ticket(k + 1));
    const messages = [];
    nextMessage = 100000;
    for (const t of tickets) {
      const n = 2 + (t.id % 3);
      for (let k = 0; k < n; k += 1) messages.push(message((nextMessage += 1), t.id, ms(t.created_datetime) + k * 20 * MIN));
    }
    data = {
      tickets,
      messages,
      customers: Array.from({ length: 280 }, (_, k) => customer(k)),
      surveys: Array.from({ length: 150 }, (_, k) => {
        const created = T0 + (k + 1) * 12 * HOUR;
        return { id: 7000 + k, uri: `/api/satisfaction-surveys/${7000 + k}/`, ticket_id: 3 * (k + 1), customer_id: 5000 + (k % 280), score: k % 6 ? 1 + (k % 5) : null, body_text: k % 4 ? null : 'Quick and helpful', meta: null, created_datetime: gt(created), should_send_datetime: gt(created + 24 * HOUR), sent_datetime: gt(created + 24 * HOUR), scored_datetime: k % 6 ? gt(created + 30 * HOUR) : null };
      }),
      events: Array.from({ length: 900 }, (_, k) => ({ id: 2000000 + k, uri: `/api/events/${2000000 + k}/`, context: `b0c6e5a4-0000-4000-8000-${String(k).padStart(12, '0')}`, type: ['ticket-created', 'ticket-updated', 'ticket-message-created', 'ticket-closed'][k % 4], object_type: k % 4 === 2 ? 'TicketMessage' : 'Ticket', object_id: 1 + (k % 640), user_id: k % 3 ? 300 + (k % 14) : null, data: { status: k % 4 === 3 ? 'closed' : 'open' }, created_datetime: gt(T0 + k * 2 * HOUR + 7 * MIN) })),
      users: Array.from({ length: 14 }, (_, k) => ({ id: 300 + k, email: `agent${k}@rosetta.example`, name: `Agent ${k}`, firstname: 'Agent', lastname: String(k), role: { name: k === 0 ? 'admin' : k === 13 ? 'bot' : 'agent' }, active: k !== 12, bio: null, country: 'MK', language: 'en', timezone: 'Europe/Skopje', external_id: null, meta: { profile_picture_url: null, sso: null }, created_datetime: gt(T0 - 300 * 24 * HOUR + k * HOUR), updated_datetime: gt(T0 - 10 * 24 * HOUR), deactivated_datetime: k === 12 ? gt(T0) : null })),
      teams: Array.from({ length: 4 }, (_, k) => ({ id: 40 + k, uri: `/api/teams/${40 + k}/`, name: `Team ${k}`, description: ['Tier 1', 'Tier 2', 'Billing', 'Returns'][k], default_email_integration_id: k === 2 ? 61 : null, decoration: { emoji: null }, members: [{ id: 300 + k, name: `Agent ${k}`, email: `agent${k}@rosetta.example`, meta: null }, { id: 304 + k, name: `Agent ${4 + k}`, email: `agent${4 + k}@rosetta.example`, meta: null }], created_datetime: gt(T0 - 200 * 24 * HOUR + k * HOUR) })),
      tags: Array.from({ length: 25 }, (_, k) => ({ id: 900 + k, uri: `/api/tags/${900 + k}/`, name: `tag-${k}`, description: k % 5 ? null : 'Escalate', usage: 20 + k, decoration: { color: '#F58D86' }, created_datetime: gt(T0 - 100 * 24 * HOUR + k * HOUR), deleted_datetime: null })),
      views: Array.from({ length: 9 }, (_, k) => ({ id: 60 + k, uri: `/api/views/${60 + k}/`, name: ['Inbox', 'Unassigned', 'All', 'Spam', 'Trash', 'Closed', 'VIP', 'Refunds', 'Mine'][k], type: 'ticket-list', category: k < 6 ? 'system' : 'user', visibility: k === 8 ? 'private' : 'public', slug: null, search: null, filters: k === 6 ? "containsAll(ticket.tags.name, ['vip'])" : 'eq(ticket.status, \'open\')', order_by: 'updated_datetime', order_dir: 'desc', fields: ['details', 'tags', 'customer', 'updated'], decoration: { emoji: null }, shared_with_teams: k === 7 ? [{ id: 42, name: 'Team 2' }] : [], shared_with_users: [], created_datetime: gt(T0 - 150 * 24 * HOUR + k * HOUR), deactivated_datetime: null })),
      integrations: Array.from({ length: 6 }, (_, k) => ({ id: 61 + k, uri: `/api/integrations/${61 + k}/`, name: ['support@rosetta.example', 'Rosetta chat', 'Rosetta shop', 'Order lookup', 'Phone', 'Facebook page'][k], type: ['email', 'gorgias_chat', 'shopify', 'http', 'phone', 'facebook'][k], description: null, managed: k === 2, application_id: null, business_hours_id: null, user: { id: 300 }, created_datetime: gt(T0 - 120 * 24 * HOUR + k * HOUR), updated_datetime: gt(T0 - 20 * 24 * HOUR), deactivated_datetime: null, http: k === 3 ? { url: 'https://orders.example/lookup', method: 'GET', triggers: { 'ticket-created': true } } : null })),
    };
  };
  build();

  // A cursor page in Gorgias's shape. The cursor is opaque; here it is an
  // offset in base64.
  const list = (req, rows, { orders, uri }) => {
    const order = req.query.get('order_by') || orders[0];
    if (!orders.includes(order)) return { status: 400, json: { error: { msg: 'Invalid order_by.', data: { order_by: [`Must be one of ${orders.join(', ')}`] } } } };
    const limit = Number(req.query.get('limit') || 30);
    if (!(limit >= 1 && limit <= 100)) return { status: 400, json: { error: { msg: 'Invalid limit.', data: { limit: ['Must be between 1 and 100.'] } } } };
    const [field, dir] = order.split(':');
    const sign = dir === 'desc' ? -1 : 1;
    const value = (r) => (field.endsWith('_datetime') ? ms(r[field]) : r[field]);
    const sorted = rows.slice().sort((a, b) => sign * ((value(a) > value(b)) - (value(a) < value(b)) || a.id - b.id));
    const cursor = req.query.get('cursor');
    const from = cursor ? Number(Buffer.from(cursor, 'base64').toString().split('__')[1]) : 0;
    const page = sorted.slice(from, from + limit);
    const next = from + limit < sorted.length ? Buffer.from(`next__${from + limit}`).toString('base64') : null;
    const prev = from > 0 ? Buffer.from(`prev__${Math.max(0, from - limit)}`).toString('base64') : null;
    return { json: { data: page, object: 'list', uri: uri, meta: { prev_cursor: prev, next_cursor: next, total_resources: null } }, headers: { 'x-gorgias-account-api-call-limit': `${calls % 40}/40` } };
  };
  const BY_CREATED = ['created_datetime:desc', 'created_datetime:asc'];
  const BY_CREATED_OR_UPDATED = ['created_datetime:desc', 'created_datetime:asc', 'updated_datetime:asc', 'updated_datetime:desc'];

  const handler = (req) => {
    const auth = `Basic ${Buffer.from(`${EMAIL}:${KEY}`).toString('base64')}`;
    if (req.headers.authorization !== auth) return { status: 401, json: { error: { msg: 'Unauthorized: wrong username or API key.' } } };
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { msg: 'Too many requests.' } } };
    switch (req.path) {
      case '/api/account':
        return { json: { domain: DOMAIN, status: { status: 'active' }, created_datetime: gt(T0 - 400 * 24 * HOUR), settings: [] } };
      case '/api/tickets':
        return list(req, data.tickets, { orders: BY_CREATED_OR_UPDATED, uri: '/api/tickets' });
      case '/api/messages':
        return list(req, data.messages, { orders: BY_CREATED, uri: '/api/messages' });
      case '/api/customers':
        return list(req, data.customers, { orders: BY_CREATED_OR_UPDATED, uri: '/api/customers' });
      case '/api/satisfaction-surveys':
        return list(req, data.surveys, { orders: BY_CREATED, uri: '/api/satisfaction-surveys' });
      case '/api/events': {
        const gte = req.query.get('created_datetime[gte]');
        const from = gte ? Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(gte) ? gte : `${gte}Z`) : -Infinity;
        if (Number.isNaN(from)) return { status: 400, json: { error: { msg: 'Invalid created_datetime.' } } };
        return list(req, data.events.filter((e) => ms(e.created_datetime) >= from), { orders: BY_CREATED, uri: '/api/events' });
      }
      case '/api/users':
        return list(req, data.users, { orders: ['name:asc', 'created_datetime:asc', 'created_datetime:desc'], uri: '/api/users' });
      case '/api/teams':
        return list(req, data.teams, { orders: BY_CREATED, uri: '/api/teams' });
      case '/api/tags':
        return list(req, data.tags, { orders: BY_CREATED, uri: '/api/tags' });
      case '/api/views':
        return list(req, data.views, { orders: BY_CREATED, uri: '/api/views' });
      case '/api/integrations':
        return list(req, data.integrations, { orders: BY_CREATED, uri: '/api/integrations' });
      default:
        return { status: 404, json: { error: { msg: 'Not found.' } } };
    }
  };

  return {
    email: EMAIL,
    key: KEY,
    domain: DOMAIN,
    handler,
    reset: build,
    // 5 new tickets with 2 messages each, 3 changed tickets with a new
    // message each, 2 new and 2 changed customers, 3 new surveys, 20 new
    // events and a new tag.
    advance: () => {
      const now = Date.now() - 10 * MIN;
      for (let k = 1; k <= 5; k += 1) {
        const t = ticket(640 + k, now + k * 1000);
        t.created_datetime = gt(now + k * 1000 - 500);
        data.tickets.push(t);
        for (let m = 0; m < 2; m += 1) data.messages.push(message((nextMessage += 1), t.id, now + k * 1000 + m * 100));
      }
      for (const i of [5, 50, 500]) {
        Object.assign(data.tickets[i - 1], { status: 'closed', closed_datetime: gt(now + 20000 + i), updated_datetime: gt(now + 20000 + i) });
        data.messages.push(message((nextMessage += 1), i, now + 20000 + i));
      }
      for (let k = 0; k < 2; k += 1) data.customers.push(customer(280 + k, now + 30000 + k * 1000));
      for (const i of [10, 20]) Object.assign(data.customers[i], { note: 'Moved to wholesale', updated_datetime: gt(now + 40000 + i) });
      for (let k = 0; k < 3; k += 1) data.surveys.push({ ...data.surveys[0], id: 7150 + k, ticket_id: 641 + k, created_datetime: gt(now + 50000 + k), scored_datetime: null, score: null });
      for (let k = 0; k < 20; k += 1) data.events.push({ ...data.events[0], id: 2000900 + k, object_id: 641 + (k % 5), created_datetime: gt(now + 60000 + k * 1000) });
      data.tags.push({ ...data.tags[0], id: 925, uri: '/api/tags/925/', name: 'tag-25', created_datetime: gt(now) });
    },
  };
};

module.exports = { createGorgiasApi, EMAIL, KEY };
