'use strict';
// Recorded Help Scout Inbox (Mailbox) API for the tests, written by hand in
// the shape of Help Scout's own API reference; NOT captured from a real
// account.
//
// https://api.helpscout.net. An app signs in with OAuth2 client
// credentials: POST /v2/oauth2/token (a form with grant_type, client_id and
// client_secret) answers { token_type, access_token, expires_in: 172800 },
// sent as a Bearer token. The v2 lists (inboxes, folders, users, teams,
// tags, workflows) answer { _embedded: { <name>: [...] }, _links,
// page: { size, totalElements, totalPages, number } }, 50 to a page, picked
// with page=. The v3 lists (conversations, customers) page with an opaque
// cursor in _links.next.href (no page object); conversations take typed
// filters (inboxId, status, modifiedSince, sortField, sortOrder,
// embed=threads), 25 to a page, refuse unknown and v2 parameter names with a
// 400, and filter modifiedSince on a change time the conversation does not
// show; customers take modifiedSince and come newest first, 50 to a page.
// Errors as { logRef, message, _embedded: { errors: [{ path, message }] } },
// and one 429 on the way (with X-RateLimit-Retry-After).

const ORIGIN = 'https://api.helpscout.net';
const APP_ID = 'recorded-help-scout-app-id';
const APP_SECRET = 'recorded-help-scout-app-secret';
const TOKEN = 'recorded-help-scout-access-token';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const MAILBOXES = [101, 102, 103];
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

// Help Scout writes times as UTC to the second.
const ts = (t) => (t === null || t === undefined ? null : new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z'));
const fail = (status, message, errors) => ({ status, json: { logRef: `log-${status}`, message, ...(errors ? { _embedded: { errors } } : {}), _links: { about: { href: `${ORIGIN}/errors` } } } });
const person = (id, type = 'user') => ({ id, type, first: `First${id}`, last: `Last${id}`, email: `person${id}@example.com` });

const createHelpScoutApi = () => {
  let data;
  let calls = 0;
  let tokens = 0;

  const conversation = (k, mailboxId, created, modified, extra = {}) => ({
    id: 5000 + k,
    number: 100 + k,
    threads: 0,
    type: ['email', 'chat', 'phone'][k % 3],
    folderId: mailboxId * 10 + (k % 6),
    status: ['active', 'pending', 'closed', 'closed', 'spam'][k % 5],
    state: 'published',
    subject: `Question ${k}`,
    preview: `Hello, about question ${k}`,
    mailboxId,
    assignee: k % 4 ? person(1 + (k % 7)) : null,
    createdBy: { id: 900 + (k % 40), type: 'customer', email: `customer${k % 40}@example.com` },
    createdAt: ts(created),
    closedBy: k % 5 === 2 || k % 5 === 3 ? 1 + (k % 7) : 0,
    closedByUser: k % 5 === 2 || k % 5 === 3 ? person(1 + (k % 7)) : null,
    closedAt: k % 5 === 2 || k % 5 === 3 ? ts(modified) : null,
    userUpdatedAt: ts(modified),
    customerWaitingSince: { time: ts(created), friendly: 'a while' },
    source: { type: k % 3 === 1 ? 'chat' : 'email', via: 'customer' },
    tags: k % 3 ? [{ id: 9000 + (k % 5), color: '#929499', tag: `tag-${k % 5}` }] : [],
    cc: k % 7 === 0 ? ['boss@example.com'] : [],
    bcc: [],
    primaryCustomer: { id: 900 + (k % 40), type: 'customer', first: 'Cust', last: `${k % 40}`, email: `customer${k % 40}@example.com` },
    snooze: k % 11 === 0 ? { snoozedBy: 2, snoozedUntil: ts(modified + DAY), unsnoozeOnCustomerReply: true } : undefined,
    customFields: k % 4 === 0 ? [{ id: 8, name: 'Plan', value: '8518', text: 'Free' }] : [],
    _links: { self: { href: `${ORIGIN}/v3/conversations/${5000 + k}` }, web: { href: `https://secure.helpscout.net/conversation/${5000 + k}/${100 + k}` } },
    ...extra,
    // The change time that modifiedSince filters on; not part of the answer.
    modifiedAt: modified,
  });

  const thread = (conv, n, at, type) => ({
    id: conv.id * 10 + n,
    type,
    status: 'active',
    state: 'published',
    action: type === 'lineitem' ? { type: 'changed-ticket-assignee', text: 'Assigned to a user', associatedEntities: {} } : undefined,
    body: type === 'lineitem' ? undefined : `<p>Message ${n} on ${conv.number}</p>`,
    source: { type: 'email', via: type === 'customer' ? 'customer' : 'user' },
    customer: { id: conv.primaryCustomer.id, first: 'Cust', last: 'X', email: conv.primaryCustomer.email },
    createdBy: type === 'customer' ? { id: conv.primaryCustomer.id, type: 'customer', email: conv.primaryCustomer.email } : { ...person(2), photoUrl: 'https://example.com/a.png' },
    assignedTo: type === 'lineitem' ? person(3) : undefined,
    savedReplyId: type === 'message' && n % 2 ? 77 : undefined,
    to: type === 'message' ? [conv.primaryCustomer.email] : [],
    cc: [],
    bcc: [],
    createdAt: ts(at),
    openedAt: type === 'message' ? ts(at + HOUR) : undefined,
    rating: type === 'message' && conv.number % 7 === 0 ? { customerId: conv.primaryCustomer.id, rating: 'great', comments: 'Thanks!' } : undefined,
    _embedded: { attachments: n === 0 && conv.number % 6 === 0 ? [{ id: 1, filename: 'log.txt', mimeType: 'text/plain', size: 120, state: 'valid' }] : [] },
  });

  const threadsOf = (conv, count, from) => Array.from({ length: count }, (_, n) => thread(conv, n, from + n * HOUR, n === 0 ? 'customer' : ['message', 'note', 'lineitem'][(n - 1) % 3]));

  const customer = (k, created, updated) => ({
    id: 900 + k,
    firstName: `Cust`,
    lastName: `${k}`,
    gender: 'unknown',
    jobTitle: k % 3 ? 'Buyer' : null,
    location: 'Skopje',
    organization: k % 2 ? 'Acme, Inc' : null,
    organizationId: k % 2 ? 35 : null,
    photoType: 'default',
    photoUrl: `https://example.com/c/${k}.png`,
    age: '30-35',
    conversationCount: k % 9,
    createdAt: ts(created),
    updatedAt: ts(updated),
    background: k % 5 === 0 ? 'A long-time customer' : null,
    draft: false,
    _links: { self: { href: `${ORIGIN}/v2/customers/${900 + k}` } },
    _embedded: {
      emails: [{ id: k * 2, value: `customer${k}@example.com`, type: 'work' }].concat(k % 4 === 0 ? [{ id: k * 2 + 1, value: `c${k}@home.example`, type: 'home' }] : []),
      phones: k % 3 === 0 ? [{ id: k, value: '+38970000000', type: 'mobile' }] : [],
      chats: [],
      social_profiles: [],
      websites: [],
      properties: k % 6 === 0 ? [{ type: 'text', slug: 'plan', name: 'Plan', value: 'pro', text: 'Pro', source: { name: 'api' } }] : [],
    },
  });

  const build = () => {
    const mailboxes = MAILBOXES.map((id, i) => ({ id, name: ['Support', 'Sales', 'Billing'][i], slug: `slug${id}`, email: `${['support', 'sales', 'billing'][i]}@example.com`, createdAt: ts(T0 - 500 * DAY), updatedAt: ts(T0 + i * DAY), _links: { self: { href: `${ORIGIN}/v2/mailboxes/${id}` } } }));
    const folders = {};
    for (const id of MAILBOXES) folders[id] = ['Unassigned', 'Mine', 'Drafts', 'Assigned', 'Closed', 'Spam'].map((name, k) => ({ id: id * 10 + k, name, type: name.toLowerCase(), userId: name === 'Mine' ? 1 : 0, totalCount: 10 + k, activeCount: k, updatedAt: ts(T0 + k * DAY) }));
    const users = Array.from({ length: 55 }, (_, k) => ({ id: k + 1, firstName: `First${k + 1}`, lastName: `Last${k + 1}`, email: `person${k + 1}@example.com`, role: k === 0 ? 'owner' : k < 3 ? 'admin' : 'user', timezone: 'Europe/Skopje', photoUrl: `https://example.com/u/${k + 1}.png`, createdAt: ts(T0 - (300 - k) * DAY), updatedAt: ts(T0 + k * DAY), lastVisit: ts(T0 + 300 * DAY), type: 'user', mention: `user${k + 1}`, initials: 'FL', jobTitle: k % 2 ? 'Support' : null, phone: null, alternateEmails: k % 10 === 0 ? [`alt${k}@example.com`] : [] }));
    const teams = ['Tier 1', 'Tier 2', 'Engineers'].map((name, k) => ({ id: 60 + k, name, initials: name[0], mention: name.toLowerCase().replace(' ', ''), createdAt: ts(T0 - 100 * DAY), updatedAt: ts(T0 + k * DAY), timezone: 'America/New_York', photoUrl: null, _links: { teamMembers: { href: `${ORIGIN}/v2/teams/${60 + k}/members` } } }));
    const tags = Array.from({ length: 120 }, (_, k) => ({ id: 9000 + k, slug: `tag-${k}`, name: `Tag ${k}`, color: 'green', createdAt: ts(T0 - k * DAY), ...(k % 2 ? { updatedAt: ts(T0 + k * HOUR) } : {}), ticketCount: k % 13 }));
    const workflows = Array.from({ length: 8 }, (_, k) => ({ id: 1200 + k, mailboxId: MAILBOXES[k % 3], type: k % 2 ? 'manual' : 'automatic', status: ['active', 'inactive', 'active', 'invalid'][k % 4], order: k + 1, name: `Workflow ${k}`, createdAt: ts(T0 - 50 * DAY), modifiedAt: ts(T0 + k * DAY), _links: { self: { href: `${ORIGIN}/v2/workflows/${1200 + k}` } } }));
    // Conversations: 160 over three inboxes (one in three in 103); the
    // first 20 last changed in 2024, then one every 2 days from 2025.
    const conversations = Array.from({ length: 160 }, (_, k) => {
      const modified = k < 20 ? T0 - (40 - k) * DAY : T0 + (k - 20) * 2 * DAY;
      const conv = conversation(k, MAILBOXES[k % 3], modified - 3 * DAY, modified);
      conv.threadList = threadsOf(conv, 1 + (k % 4), modified - 3 * DAY);
      conv.threads = conv.threadList.filter((t) => t.type !== 'note' && t.type !== 'lineitem').length;
      return conv;
    });
    // Customers: 140, one a day; the first 15 last changed in 2024.
    const customers = Array.from({ length: 140 }, (_, k) => {
      const updated = k < 15 ? T0 - (30 - k) * DAY : T0 + (k - 15) * DAY + 6 * HOUR;
      return customer(k, updated - 10 * DAY, updated);
    });
    data = { mailboxes, folders, users, teams, tags, workflows, conversations, customers };
  };
  build();

  // A v2 list: 50 to a page with a page object and links.
  const v2Page = (req, name, rows) => {
    const raw = req.query.get('page');
    const number = raw === null ? 1 : Number(raw);
    if (!(Number.isInteger(number) && number >= 1)) return fail(400, 'Bad request', [{ path: 'page', message: 'must be a positive number', rejectedValue: raw }]);
    const size = 50;
    const totalPages = Math.ceil(rows.length / size);
    const href = (n) => ({ href: `${ORIGIN}${req.path}?page=${n}` });
    const links = { self: href(number), first: href(1), last: href(Math.max(totalPages, 1)), page: { href: `${ORIGIN}${req.path}{?page}`, templated: true } };
    if (number < totalPages) links.next = href(number + 1);
    if (number > 1) links.previous = href(number - 1);
    return { json: { _embedded: { [name]: rows.slice((number - 1) * size, number * size) }, _links: links, page: { size, totalElements: rows.length, totalPages, number } } };
  };

  // A v3 list: an opaque cursor (the offset and the sort it was made for).
  const v3Page = (req, name, rows, size, sortKey) => {
    let offset = 0;
    const cursor = req.query.get('cursor');
    if (cursor !== null) {
      let parsed = null;
      try {
        parsed = JSON.parse(Buffer.from(cursor, 'base64').toString());
      } catch (e) {
        parsed = null;
      }
      if (!parsed || !Number.isInteger(parsed.o)) return fail(400, 'Bad request', [{ path: 'cursor', message: 'is not valid' }]);
      if (parsed.s !== sortKey) return fail(400, 'Bad request', [{ path: 'cursor', message: 'was issued for another sort' }]);
      offset = parsed.o;
    }
    const links = { self: { href: `${ORIGIN}${req.path}?${req.query.toString()}` }, first: { href: `${ORIGIN}${req.path}` } };
    if (offset + size < rows.length) {
      const q = new URLSearchParams(req.query);
      q.set('cursor', Buffer.from(JSON.stringify({ o: offset + size, s: sortKey })).toString('base64'));
      links.next = { href: `${ORIGIN}${req.path}?${q.toString()}` };
    }
    return { json: { _embedded: { [name]: rows.slice(offset, offset + size) }, _links: links } };
  };

  const since = (req, field) => {
    const raw = req.query.get(field);
    if (raw === null) return { value: null };
    if (!TIME.test(raw)) return { error: fail(400, 'Bad request', [{ path: field, message: 'must be a date in the format yyyy-MM-ddTHH:mm:ssZ', rejectedValue: raw }]) };
    return { value: Date.parse(raw) };
  };

  // What the API answers for a conversation: without the hidden change time
  // and the thread list, and with the threads when asked for.
  const shown = (conv, embed) => {
    const { modifiedAt, threadList, ...rest } = conv;
    return { ...rest, _embedded: { threads: embed ? threadList : [] } };
  };

  const listConversations = (req) => {
    const allowed = ['inboxId', 'contactId', 'email', 'status', 'tag', 'assignedId', 'number', 'createdSince', 'modifiedSince', 'customFieldsByIds', 'embed', 'sortField', 'sortOrder', 'cursor', 'viewId'];
    for (const key of req.query.keys()) {
      if (['mailbox', 'assigned_to', 'folder', 'page', 'query'].includes(key)) return fail(400, 'Bad request', [{ path: key, message: 'is a v2 parameter; see List Conversations (v3)' }]);
      if (!allowed.includes(key)) return fail(400, 'Bad request', [{ path: key, message: 'is not a known parameter' }]);
      if (req.query.get(key) === '') return fail(400, 'Bad request', [{ path: key, message: 'may not be blank' }]);
    }
    let rows = data.conversations.slice();
    const inbox = req.query.get('inboxId');
    if (inbox !== null) {
      const ids = inbox.split(',').map(Number);
      if (ids.some((n) => !Number.isInteger(n))) return fail(400, 'Bad request', [{ path: 'inboxId', message: 'must be numbers', rejectedValue: inbox }]);
      rows = rows.filter((c) => ids.includes(c.mailboxId));
    }
    const statuses = (req.query.get('status') || 'active').split(',');
    if (!statuses.includes('all')) {
      const wanted = new Set(statuses.flatMap((s) => (s === 'open' ? ['active', 'pending'] : [s])));
      rows = rows.filter((c) => wanted.has(c.status));
    }
    const m = since(req, 'modifiedSince');
    if (m.error) return m.error;
    if (m.value !== null) rows = rows.filter((c) => c.modifiedAt > m.value);
    const field = req.query.get('sortField') || 'createdAt';
    const order = req.query.get('sortOrder') || 'desc';
    if (!['createdAt', 'modifiedAt', 'waitingSince', 'number'].includes(field)) return fail(400, 'Bad request', [{ path: 'sortField', message: 'is not one of createdAt, modifiedAt, waitingSince, number', rejectedValue: field }]);
    if (!['asc', 'desc'].includes(order)) return fail(400, 'Bad request', [{ path: 'sortOrder', message: 'is not asc or desc', rejectedValue: order }]);
    const value = (c) => (field === 'createdAt' ? Date.parse(c.createdAt) : field === 'modifiedAt' ? c.modifiedAt : field === 'number' ? c.number : Date.parse(c.customerWaitingSince.time));
    rows.sort((a, b) => value(a) - value(b) || a.id - b.id);
    if (order === 'desc') rows.reverse();
    const embed = req.query.get('embed');
    if (embed !== null && embed !== 'threads') return fail(400, 'Bad request', [{ path: 'embed', message: 'must be threads', rejectedValue: embed }]);
    return v3Page(req, 'conversations', rows.map((c) => shown(c, embed === 'threads')), 25, `${field}:${order}`);
  };

  const listCustomers = (req) => {
    const m = since(req, 'modifiedSince');
    if (m.error) return m.error;
    let rows = data.customers.slice();
    if (m.value !== null) rows = rows.filter((c) => Date.parse(c.updatedAt) > m.value);
    rows.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id - a.id);
    return v3Page(req, 'customers', rows, 50, 'createdAt:desc');
  };

  const token = (req) => {
    const form = typeof req.body === 'object' && req.body ? req.body : {};
    if (req.method !== 'POST' || form.grant_type !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'Only client_credentials and authorization_code are supported' } };
    if (form.client_id !== APP_ID || form.client_secret !== APP_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'Invalid client credentials' } };
    tokens += 1;
    return { json: { token_type: 'bearer', access_token: TOKEN, expires_in: 172800 } };
  };

  const handler = (req) => {
    if (req.path === '/v2/oauth2/token') return token(req);
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'Unauthorized');
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'X-RateLimit-Retry-After': '1', 'X-RateLimit-Limit-Minute': '200', 'X-RateLimit-Remaining-Minute': '0' }, json: { logRef: 'log-429', message: 'Rate limit exceeded' } };
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    const p = req.path;
    if (p === '/v2/users/me') return { json: { ...data.users[0], _links: { self: { href: `${ORIGIN}/v2/users/1` } } } };
    if (p === '/v2/mailboxes') return v2Page(req, 'mailboxes', data.mailboxes);
    const folders = /^\/v2\/mailboxes\/(\d+)\/folders$/.exec(p);
    if (folders) return data.folders[folders[1]] ? v2Page(req, 'folders', data.folders[folders[1]]) : fail(404, 'Not found');
    if (p === '/v2/users') return v2Page(req, 'users', data.users);
    if (p === '/v2/teams') return v2Page(req, 'teams', data.teams);
    if (p === '/v2/tags') return v2Page(req, 'tags', data.tags);
    if (p === '/v2/workflows') return v2Page(req, 'workflows', data.workflows);
    if (p === '/v3/conversations') return listConversations(req);
    if (p === '/v3/customers') return listCustomers(req);
    return fail(404, 'Not found');
  };

  return {
    appId: APP_ID,
    appSecret: APP_SECRET,
    token: TOKEN,
    handler,
    tokens: () => tokens,
    // A new conversation in 101 (two threads), a reply on one in 102, a
    // change in 103 (not read), a new customer and a changed one, a new tag
    // and a new user.
    advance: () => {
      const now = Date.now();
      const created = conversation(160, 101, now - 2 * HOUR, now - HOUR, { status: 'active' });
      created.threadList = threadsOf(created, 2, now - 2 * HOUR);
      created.threads = 2;
      data.conversations.push(created);
      const replied = data.conversations.find((c) => c.number === 100 + 100);
      replied.threadList.push(thread(replied, replied.threadList.length, now - 30 * 60 * 1000, 'message'));
      Object.assign(replied, { status: 'pending', userUpdatedAt: ts(now - 30 * 60 * 1000), modifiedAt: now - 30 * 60 * 1000, threads: replied.threads + 1 });
      const other = data.conversations.find((c) => c.mailboxId === 103 && c.modifiedAt > T0);
      Object.assign(other, { status: 'closed', modifiedAt: now - HOUR });
      data.customers.push(customer(140, now - 3 * HOUR, now - 3 * HOUR));
      Object.assign(data.customers.find((c) => c.id === 900 + 50), { jobTitle: 'Manager', updatedAt: ts(now - HOUR) });
      data.tags.push({ id: 9120, slug: 'new-tag', name: 'New tag', color: 'blue', createdAt: ts(now - HOUR), ticketCount: 0 });
      data.users.push({ ...data.users[54], id: 56, email: 'person56@example.com', firstName: 'First56', createdAt: ts(now - HOUR), updatedAt: ts(now - HOUR) });
    },
  };
};

module.exports = { createHelpScoutApi, ORIGIN };
