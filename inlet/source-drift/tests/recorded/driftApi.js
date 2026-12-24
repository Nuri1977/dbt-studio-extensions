'use strict';
// Recorded Drift REST API for the tests, written by hand in the shape of
// Drift's own API reference (devdocs.drift.com); NOT captured from a real
// account.
//
// https://driftapi.com, signed in with "Authorization: Bearer <token>" (the
// token of an app installed to one's own organization). Answers carry their
// content in `data`; errors are { error: { type, message } } (403
// authentication_error for a bad token, 429 rate_limit). What is here:
// - GET /conversations/list: limit (max 50, default 25) and a `next` cursor;
//   most recently updated first; `pagination: { more, next }` only while
//   there are more.
// - GET /conversations/{id}/messages: { data: { messages } }, pages of 50,
//   `pagination.next` while there are more.
// - GET /contacts/{id}: { data: { id, createdAt, attributes } }; 404
//   not_found for a contact that is gone.
// - GET /accounts: index and size (max 65): { data: { accounts, total, next } },
//   next ("/accounts?index=..&size=..") left out on the last page.
// - GET /users/list, GET /teams/org: { data: [...] }, no paging.
// - GET /playbooks/list: a bare list.
// - GET /users/meetings/org: min_start_time and max_start_time (epoch
//   milliseconds, both needed), limit (up to 1000); meetings by slot start.
// Times are epoch milliseconds. The ninth call is answered 429 once.

const ORIGIN = 'https://driftapi.com';
const TOKEN = 'sample-drift-token-for-tests';
const ORG = 1000;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

const fail = (status, type, message) => ({ status, json: { error: { type, message } } });

const createDriftApi = () => {
  let data;
  let calls = 0;

  const makeMessage = (conversationId, id, createdAt, k) => {
    const fromContact = k % 2 === 0;
    return {
      id,
      orgId: ORG,
      body: fromContact ? `<p>Hello, question ${k}</p>` : `Thanks for asking (${k})`,
      author: { type: fromContact ? 'contact' : 'user', id: fromContact ? 0 : 5000 + (k % 12), bot: !fromContact && k % 5 === 1 },
      type: k % 7 === 6 ? 'private_note' : 'chat',
      conversationId,
      createdAt,
      ...(fromContact ? { context: { ip: '192.0.2.10', userAgent: 'Mozilla/5.0' } } : {}),
      ...(k % 9 === 3 ? { buttons: [{ label: 'Book a meeting', value: 'book', type: 'action' }] } : {}),
      attributes: {},
    };
  };

  const makeConversation = (k, createdAt, updatedAt) => {
    const id = 7000000 + k;
    const contactId = 900000 + (k % 120);
    const count = k % 40 === 7 ? 57 : 2 + (k % 3);
    const messages = Array.from({ length: count }, (_, j) => makeMessage(id, id * 100 + j, createdAt + j * MIN, j));
    return {
      conversation: {
        id,
        status: ['open', 'closed', 'pending', 'closed'][k % 4],
        contactId,
        inboxId: 62491 + (k % 2),
        createdAt,
        updatedAt,
        participants: [5000 + (k % 12)],
        ...(k % 3 === 0 ? { relatedPlaybookId: 300 + (k % 6) } : {}),
        conversationTags: k % 5 === 0 ? [{ color: '0960C5', name: 'pricing' }] : [],
      },
      messages,
    };
  };

  const makeContact = (id, createdAt) => {
    const n = id - 900000;
    return {
      id,
      createdAt,
      attributes: {
        email: `visitor${n}@example.com`,
        name: `Visitor ${n}`,
        first_name: `Visitor${n}`,
        last_name: `Last${n}`,
        ...(n % 4 === 0 ? { phone: `+1206555${String(n).padStart(4, '0')}` } : {}),
        externalId: n % 3 === 0 ? `crm-${n}` : undefined,
        tags: n % 6 === 0 ? [{ name: 'vip', color: 'FF5733' }] : [],
        last_active: createdAt + 3 * DAY,
        start_date: createdAt,
        socialProfiles: {},
        company_size: n % 2 ? '11-50' : '51-200',
      },
    };
  };

  const build = () => {
    // 260 conversations, one every 6 hours; the 30 oldest were last updated
    // before 2025, except two of them reopened in February 2025 (with one
    // new message each).
    const threads = Array.from({ length: 260 }, (_, k) => {
      const created = T0 + (k - 30) * 6 * HOUR + 15 * MIN;
      return makeConversation(k, created, created + 2 * HOUR);
    });
    for (const [k, at] of [[20, T0 + 40 * DAY], [25, T0 + 41 * DAY]]) {
      const t = threads[k];
      t.conversation.updatedAt = at;
      t.conversation.status = 'open';
      t.messages.push(makeMessage(t.conversation.id, t.conversation.id * 100 + 99, at, 0));
    }
    // Contacts 900000 to 900118; contact 900119 was deleted.
    const contacts = new Map();
    for (let n = 0; n < 119; n += 1) contacts.set(900000 + n, makeContact(900000 + n, T0 - 60 * DAY + n * HOUR));
    const accounts = Array.from({ length: 150 }, (_, k) => ({
      ownerId: 5000 + (k % 12),
      name: `Company ${k}`,
      domain: `company${k}.example.com`,
      accountId: `${1000 + k}_company${k}.example.com`,
      customProperties: k % 4 === 0 ? [{ label: 'Tier', name: 'tier', value: 'Gold', type: 'STRING' }] : [],
      deleted: k % 25 === 24,
      createDateTime: T0 - (200 - k) * DAY,
      updateDateTime: T0 + k * DAY,
      targeted: k % 3 === 0,
    }));
    const users = Array.from({ length: 12 }, (_, k) => ({
      id: 5000 + k,
      orgId: ORG,
      name: `Agent ${k}`,
      ...(k % 3 === 0 ? { alias: `A${k}` } : {}),
      email: `agent${k}@example.com`,
      locale: 'en-US',
      availability: ['AVAILABLE', 'OFFLINE', 'ON_CALL'][k % 3],
      role: k === 0 ? 'admin' : 'member',
      timeZone: 'America/New_York',
      avatarUrl: `https://example.com/a${k}.png`,
      verified: true,
      bot: k === 11,
      createdAt: T0 - (300 - k) * DAY,
      updatedAt: T0 + k * DAY,
    }));
    const teams = Array.from({ length: 3 }, (_, k) => ({
      id: 800 + k,
      orgId: ORG,
      workspaceId: `ws-${k}`,
      name: ['Sales', 'Support', 'Success'][k],
      updatedAt: T0 + k * DAY,
      members: users.filter((u, i) => i % 3 === k).map((u) => u.id),
      owner: 5000 + k,
      status: 'ENABLED',
      main: k === 0,
      autoOffline: k === 1,
      teamCsatEnabled: k !== 2,
      teamAvailabilityMode: 'ALWAYS_ONLINE',
      responseTimerEnabled: false,
    }));
    const playbooks = Array.from({ length: 6 }, (_, k) => ({
      id: 300 + k,
      name: `Playbook ${k}`,
      orgId: ORG,
      meta: { channel: 'web' },
      createdAt: T0 - (50 - k) * DAY,
      updatedAt: T0 + k * DAY,
      createdAuthorId: 5000,
      updatedAuthorId: 5000 + k,
      interactionId: 40000 + k,
      reportType: k % 2 ? 'BOOK_MORE_MEETINGS' : 'CONVERSATIONAL_LANDING_PAGE',
      goals: [{ id: `goal-${k}`, message: 'Booked a meeting' }],
    }));
    data = { threads, contacts, accounts, users, teams, playbooks };
  };
  build();

  // Meetings: one every 20 hours from 30 days before to 80 days after the
  // moment asked about (relative to now, since Drift keeps only the last
  // 30 days), made fresh on each call so the windows line up with `now`.
  let meetingSeed = null;
  let extraMeetings = 0;
  const meetings = () => {
    if (meetingSeed === null) meetingSeed = Math.floor(Date.now() / HOUR) * HOUR;
    const out = [];
    for (let k = 0; k < 132 + extraMeetings; k += 1) {
      const slotStart = meetingSeed - 30 * DAY + 2 * HOUR + k * 20 * HOUR;
      out.push({
        conversationId: 7000000 + (k % 260),
        agentId: 5000 + (k % 12),
        orgId: ORG,
        status: k % 10 === 9 ? 'CANCELED' : 'ACTIVE',
        meetingSource: ['PLAYBOOK_DROP', 'EMAIL_DROP'][k % 2],
        schedulerId: 900000 + (k % 119),
        eventId: `event${k}`,
        slug: `mtg${String(k).padStart(4, '0')}`,
        slotStart,
        slotEnd: slotStart + 30 * MIN,
        updatedAt: slotStart - 3 * DAY,
        scheduledAt: slotStart - 3 * DAY,
        meetingType: 'New Meeting',
        meetingSlug: '',
        isOrgSlug: false,
        endUserTimeZone: 'America/Los_Angeles',
        conferenceType: k % 2 ? 'ZOOM' : 'NONE',
        conferenceDetails: k % 2 ? { url: `https://example.com/meet/${k}` } : null,
        isRecurring: false,
        isPrivate: false,
        ...(k % 4 === 0 ? { meetingNotes: 'Wants a demo', bookedBy: 5000 } : {}),
      });
    }
    return out;
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(403, 'authentication_error', 'Missing proper authorization');
    calls += 1;
    if (calls === 9) return { status: 429, headers: { 'retry-after': '1' }, ...fail(429, 'rate_limit', 'You have maxed your number of API calls for the provided time window.') };
    if (req.method !== 'GET') return fail(405, 'validation_error', 'Method not allowed');
    const p = req.path;
    if (p === '/users/list') return { json: { data: data.users } };
    if (p === '/teams/org') return { json: { data: data.teams } };
    if (p === '/playbooks/list') return { json: data.playbooks };
    if (p === '/conversations/list') {
      const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 25;
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) return { status: 400, json: { errors: [{ type: 'validation_error', message: 'limit must be between 1 and 50', param: 'limit' }] } };
      const from = req.query.has('next') ? Number(req.query.get('next')) : 0;
      if (!Number.isInteger(from) || from < 0) return { status: 400, json: { errors: [{ type: 'validation_error', message: 'Invalid next cursor', param: 'next' }] } };
      const rows = data.threads.map((t) => t.conversation).sort((a, b) => b.updatedAt - a.updatedAt || b.id - a.id);
      const out = { data: rows.slice(from, from + limit).map(({ id, status, contactId, inboxId, createdAt, updatedAt }) => ({ id, status, contactId, inboxId, createdAt, updatedAt })) };
      if (from + limit < rows.length) out.pagination = { more: true, next: String(from + limit) };
      return { json: out };
    }
    let m = p.match(/^\/conversations\/(\d+)\/messages$/);
    if (m) {
      const t = data.threads.find((x) => String(x.conversation.id) === m[1]);
      if (!t) return fail(404, 'not_found', 'Conversation not found');
      const from = req.query.has('next') ? Number(req.query.get('next')) : 0;
      const out = { data: { messages: t.messages.slice(from, from + 50) } };
      if (from + 50 < t.messages.length) out.pagination = { more: true, next: String(from + 50) };
      return { json: out };
    }
    m = p.match(/^\/contacts\/(\d+)$/);
    if (m) {
      const c = data.contacts.get(Number(m[1]));
      return c ? { json: { data: c } } : fail(404, 'not_found', 'Contact not found');
    }
    if (p === '/accounts') {
      const index = req.query.has('index') ? Number(req.query.get('index')) : 0;
      const size = req.query.has('size') ? Number(req.query.get('size')) : 10;
      if (!Number.isInteger(size) || size < 1 || size > 65) return fail(400, 'validation_error', 'size must be between 1 and 65');
      const out = { accounts: data.accounts.slice(index, index + size), total: data.accounts.length };
      if (index + size < data.accounts.length) out.next = `/accounts?index=${index + size}&size=${size}`;
      return { json: { data: out } };
    }
    if (p === '/users/meetings/org') {
      const min = Number(req.query.get('min_start_time'));
      const max = Number(req.query.get('max_start_time'));
      if (!req.query.get('min_start_time') || !req.query.get('max_start_time') || !Number.isFinite(min) || !Number.isFinite(max)) return fail(400, 'validation_error', 'min_start_time and max_start_time are required');
      const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 100;
      if (!(limit >= 0 && limit <= 1000)) return fail(400, 'validation_error', 'limit must be between 0 and 1000');
      return { json: { data: meetings().filter((x) => x.slotStart >= min && x.slotStart <= max).slice(0, limit) } };
    }
    return fail(404, 'not_found', 'Not found');
  };

  return {
    token: TOKEN,
    handler,
    // Three new conversations (one with a new contact); a new message in
    // conversation 7000100 and conversation 7000101 closed (both updated);
    // a new user and a new account; a meeting booked.
    advance: () => {
      const now = Date.now();
      data.contacts.set(900500, makeContact(900500, now - 5 * HOUR));
      for (let k = 0; k < 3; k += 1) {
        const t = makeConversation(260 + k, now - (4 - k) * HOUR, now - (4 - k) * HOUR + 10 * MIN);
        if (k === 2) t.conversation.contactId = 900500;
        data.threads.push(t);
      }
      const t100 = data.threads[100];
      t100.messages.push(makeMessage(t100.conversation.id, t100.conversation.id * 100 + 98, now - 30 * MIN, 1));
      t100.conversation.updatedAt = now - 30 * MIN;
      Object.assign(data.threads[101].conversation, { status: 'closed', updatedAt: now - 20 * MIN });
      data.users.push({ ...data.users[1], id: 5012, name: 'Agent 12', email: 'agent12@example.com', createdAt: now - HOUR, updatedAt: now - HOUR });
      data.accounts.push({ ...data.accounts[1], accountId: '1150_company150.example.com', name: 'Company 150', domain: 'company150.example.com', createDateTime: now - HOUR, updateDateTime: now - HOUR });
      extraMeetings = 1;
    },
  };
};

module.exports = { createDriftApi, ORIGIN };
