'use strict';
// Recorded Zendesk Support API for the tests: tickets, ticket events with
// comment events, users, organizations, groups, ticket fields and
// satisfaction ratings in the shape Zendesk's API reference documents,
// served the way the endpoints answer: the cursor-based incremental exports
// (start_time, after_cursor, after_url, end_of_stream), the time-based
// exports (start_time, next_page, end_time, end_of_stream; pages of 100 here
// instead of 1,000 so paging is used), cursor paging with page[size] for the
// lists, users/me, basic auth with an API token or a bearer token, and one
// 429 with Retry-After. Not captured from a real account.

const SUB = 'rosetta';
const EMAIL = 'admin@example.com';
const API_TOKEN = 'recordedZendeskToken0000000000000000000';
const OAUTH = 'recorded-oauth-token';
const T0 = Date.parse('2025-01-01T00:00:00Z') / 1000;
const iso = (s) => new Date(s * 1000).toISOString().replace('.000Z', 'Z');
const STATUSES = ['new', 'open', 'pending', 'hold', 'solved', 'closed'];

const ticket = (i, updated, createdAt) => {
  const created = createdAt || T0 + i * 3 * 3600;
  const upd = updated || created + (i % 6) * 1800;
  return {
    url: `https://${SUB}.zendesk.com/api/v2/tickets/${i}.json`, id: i, external_id: null, via: { channel: i % 3 ? 'email' : 'web', source: { from: {}, to: {}, rel: null } }, created_at: iso(created), updated_at: iso(upd), generated_timestamp: upd,
    type: i % 5 === 0 ? 'incident' : 'question', subject: `Help with order ${i}`, raw_subject: `Help with order ${i}`, description: `I need help with order ${i}.`, priority: ['low', 'normal', 'high', 'urgent'][i % 4], status: i % 50 === 0 ? 'deleted' : STATUSES[i % 6], recipient: `support@${SUB}.zendesk.com`,
    requester_id: 1000 + (i % 240) + 11, submitter_id: 1000 + (i % 240) + 11, assignee_id: 1000 + (i % 10) + 1, organization_id: i % 4 ? 500 + (i % 60) + 1 : null, group_id: 400 + (i % 6) + 1, brand_id: 360000001, ticket_form_id: 360000010, custom_status_id: 1 + (i % 6), problem_id: null, has_incidents: false, is_public: true, due_at: null,
    tags: i % 7 === 0 ? ['refund', 'vip'] : ['order'], custom_fields: [{ id: 360000101, value: i % 2 ? 'web_shop' : 'pos' }, { id: 360000102, value: String(i % 5) }], satisfaction_rating: i % 4 === 0 ? { score: 'good' } : { score: 'unoffered' },
    collaborator_ids: [], follower_ids: [], email_cc_ids: [], followup_ids: [], sharing_agreement_ids: [], allow_channelback: false, allow_attachments: true, from_messaging_channel: false,
  };
};

const user = (i, updated) => {
  const created = T0 + i * 7200;
  const agent = i <= 10;
  return { id: 1000 + i, url: `https://${SUB}.zendesk.com/api/v2/users/${1000 + i}.json`, name: agent ? `Agent ${i}` : `Customer ${i}`, email: agent ? `agent${i}@example.com` : `customer${i}@example.com`, created_at: iso(created), updated_at: iso(updated || created + 600), time_zone: 'Belgrade', iana_time_zone: 'Europe/Skopje', phone: i % 3 ? null : `+38970${String(100000 + i).slice(-6)}`, shared_phone_number: null, photo: null, locale_id: 1, locale: 'en-US', organization_id: agent ? null : 500 + (i % 60) + 1, role: i === 1 ? 'admin' : agent ? 'agent' : 'end-user', verified: true, external_id: null, tags: [], alias: null, active: i % 40 !== 0, shared: false, shared_agent: false, last_login_at: agent ? iso(created + 86400) : null, two_factor_auth_enabled: agent, signature: null, details: null, notes: null, role_type: agent ? 0 : null, custom_role_id: agent ? 360000200 : null, moderator: agent, ticket_restriction: agent ? null : 'requested', only_private_comments: false, restricted_agent: !agent, suspended: false, default_group_id: agent ? 401 : null, report_csv: false, user_fields: { plan: i % 2 ? 'pro' : 'free' } };
};

const organization = (i, updated) => {
  const created = T0 + i * 86400;
  return { url: `https://${SUB}.zendesk.com/api/v2/organizations/${500 + i}.json`, id: 500 + i, name: `Company ${i}`, shared_tickets: false, shared_comments: false, external_id: null, created_at: iso(created), updated_at: iso(updated || created + 3600), domain_names: [`company${i}.example.com`], details: null, notes: null, group_id: null, tags: i % 5 === 0 ? ['enterprise'] : [], organization_fields: { tier: ['bronze', 'silver', 'gold'][i % 3] }, deleted_at: null };
};

// The comments of ticket i: one per audit, 1 to 4 of them.
const auditsOf = (t, extra = 0) => {
  const n = 1 + (t.id % 4) + extra;
  const created = Date.parse(t.created_at) / 1000;
  return Array.from({ length: n }, (_, k) => {
    const at = k === n - 1 && extra ? Date.parse(t.updated_at) / 1000 : created + k * 1200;
    return {
      id: t.id * 1000 + k, ticket_id: t.id, timestamp: at, created_at: iso(at), updater_id: k % 2 ? t.assignee_id : t.requester_id, via: { channel: 'email', source: { from: {}, to: {}, rel: null } }, event_type: 'Audit', metadata: { system: { client: 'Mozilla/5.0', location: 'Skopje, North Macedonia' }, custom: {} },
      child_events: [
        { id: t.id * 1000 + k + 500, event_type: 'Comment', created_at: iso(at), author_id: k % 2 ? t.assignee_id : t.requester_id, body: `Comment ${k + 1} on ticket ${t.id}`, html_body: `<div class="zd-comment"><p>Comment ${k + 1} on ticket ${t.id}</p></div>`, plain_body: `Comment ${k + 1} on ticket ${t.id}`, public: k % 3 !== 2, attachments: [], audit_id: t.id * 1000 + k, type: 'Comment' },
        ...(k === 0 ? [{ id: t.id * 1000 + k + 900, event_type: 'Create', field_name: 'status', value: 'new' }] : [{ id: t.id * 1000 + k + 900, event_type: 'Change', field_name: 'status', value: 'open', previous_value: 'new' }]),
      ],
    };
  });
};

const createZendeskApi = () => {
  let data;
  let calls = 0;
  const build = () => {
    data = {
      tickets: Array.from({ length: 600 }, (_, k) => ticket(k + 1)),
      users: Array.from({ length: 250 }, (_, k) => user(k + 1)),
      organizations: Array.from({ length: 60 }, (_, k) => organization(k + 1)),
      extraComments: new Map(),
      groups: Array.from({ length: 6 }, (_, k) => ({ url: `https://${SUB}.zendesk.com/api/v2/groups/${401 + k}.json`, id: 401 + k, is_public: true, name: ['Support', 'Billing', 'Shipping', 'Returns', 'VIP', 'Tier 2'][k], description: '', default: k === 0, deleted: false, created_at: '2024-01-01T00:00:00Z', updated_at: '2024-06-01T00:00:00Z' })),
      ticket_fields: Array.from({ length: 18 }, (_, k) => ({ url: `https://${SUB}.zendesk.com/api/v2/ticket_fields/${360000090 + k}.json`, id: 360000090 + k, type: k < 10 ? ['subject', 'description', 'status', 'tickettype', 'priority', 'group', 'assignee', 'custom_status', 'brand', 'form'][k] : ['tagger', 'text', 'integer', 'checkbox'][k % 4], title: `Field ${k + 1}`, raw_title: `Field ${k + 1}`, description: '', raw_description: '', position: k, active: k !== 17, required: false, collapsed_for_agents: false, regexp_for_validation: null, title_in_portal: `Field ${k + 1}`, raw_title_in_portal: `Field ${k + 1}`, visible_in_portal: k < 5, editable_in_portal: k < 3, required_in_portal: false, tag: null, created_at: '2024-01-01T00:00:00Z', updated_at: '2024-02-01T00:00:00Z', removable: k >= 10, key: null, agent_description: null, ...(k % 4 === 2 && k >= 10 ? { custom_field_options: [{ id: 1, name: 'Web shop', raw_name: 'Web shop', value: 'web_shop', default: false }] } : {}) })),
      satisfaction_ratings: Array.from({ length: 150 }, (_, k) => {
        const t = 4 * (k + 1);
        const at = T0 + t * 3 * 3600 + 7200;
        return { url: `https://${SUB}.zendesk.com/api/v2/satisfaction_ratings/${9000 + k}.json`, id: 9000 + k, assignee_id: 1000 + (t % 10) + 1, group_id: 400 + (t % 6) + 1, requester_id: 1000 + (t % 240) + 11, ticket_id: t, score: k % 6 === 0 ? 'bad' : 'good', created_at: iso(at), updated_at: iso(at), comment: k % 3 ? null : 'Quick answer, thanks', reason: k % 6 === 0 ? 'The issue took too long to resolve' : null, reason_id: k % 6 === 0 ? 1000 : null, reason_code: k % 6 === 0 ? 7 : 0 };
      }),
    };
  };
  build();

  const allEvents = () => data.tickets.flatMap((t) => auditsOf(t, data.extraComments.get(t.id) || 0));
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const dec = (s) => JSON.parse(Buffer.from(s, 'base64url').toString());
  const origin = `https://${SUB}.zendesk.com`;
  const refused = { status: 401, json: { error: "Couldn't authenticate you" } };

  const cursorExport = (req, rows, key) => {
    let state;
    if (req.query.get('cursor')) state = dec(req.query.get('cursor'));
    else {
      const start = Number(req.query.get('start_time'));
      if (!Number.isFinite(start)) return { status: 400, json: { error: 'InvalidPaginationParameter', description: 'start_time is required' } };
      if (start > Date.now() / 1000 - 60) return { status: 422, json: { error: 'InvalidValue', description: 'Too recent start_time. Use a start_time older than 1 minute' } };
      state = { start, offset: 0, size: Math.min(Number(req.query.get('per_page') || 1000), 1000) };
    }
    const all = rows.filter((r) => Date.parse(r.updated_at) / 1000 >= state.start).sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at) || a.id - b.id);
    const page = all.slice(state.offset, state.offset + 100); // pages of 100 here
    const end = state.offset + page.length >= all.length;
    const after = enc({ ...state, offset: state.offset + page.length });
    return { json: { [key]: page, after_cursor: after, before_cursor: null, after_url: `${origin}${req.path}?cursor=${after}`, before_url: null, end_of_stream: end } };
  };

  const timeExport = (req, items, key, timeOf) => {
    const start = Number(req.query.get('start_time'));
    if (!Number.isFinite(start)) return { status: 400, json: { error: 'InvalidPaginationParameter', description: 'start_time is required' } };
    if (start > Date.now() / 1000 - 60) return { status: 422, json: { error: 'InvalidValue', description: 'Too recent start_time. Use a start_time older than 1 minute' } };
    const all = items.filter((x) => timeOf(x) >= start).sort((a, b) => timeOf(a) - timeOf(b) || a.id - b.id);
    // As the export does: a page ends at a time, and the next page starts at that time (so its records come again).
    const page = all.slice(0, 100);
    const end = all.length <= 100;
    const endTime = page.length ? timeOf(page[page.length - 1]) : start;
    const include = req.query.get('include');
    return { json: { [key]: page, count: page.length, end_of_stream: end, end_time: endTime, next_page: end ? null : `${origin}${req.path}?start_time=${endTime === start ? endTime + 1 : endTime}${include ? `&include=${include}` : ''}` } };
  };

  const list = (req, rows, key) => {
    const size = Math.min(Number(req.query.get('page[size]') || 100), 100);
    const after = req.query.get('page[after]') ? dec(req.query.get('page[after]')) : 0;
    let all = rows;
    const since = req.query.get('start_time');
    if (since) all = rows.filter((r) => Date.parse(r.updated_at) / 1000 >= Number(since));
    const pageSize = Math.min(size, 40); // pages of 40 here
    const page = all.slice(after, after + pageSize);
    const more = after + page.length < all.length;
    return { json: { [key]: page, meta: { has_more: more, after_cursor: more ? enc(after + page.length) : null, before_cursor: null }, links: { next: more ? `${origin}${req.path}?page%5Bsize%5D=${size}&page%5Bafter%5D=${enc(after + page.length)}${since ? `&start_time=${since}` : ''}` : null, prev: null } } };
  };

  const handler = (req) => {
    const auth = String(req.headers.authorization || '');
    const basic = `Basic ${Buffer.from(`${EMAIL}/token:${API_TOKEN}`).toString('base64')}`;
    if (auth !== basic && auth !== `Bearer ${OAUTH}`) return refused;
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'APIRateLimitExceeded', description: 'Number of allowed incremental export API requests per minute exceeded' } };
    switch (req.path) {
      case '/api/v2/users/me.json':
        return { json: { user: { ...user(1), role: 'admin' } } };
      case '/api/v2/incremental/tickets/cursor.json':
        return cursorExport(req, data.tickets, 'tickets');
      case '/api/v2/incremental/users/cursor.json':
        return cursorExport(req, data.users, 'users');
      case '/api/v2/incremental/organizations.json':
        return timeExport(req, data.organizations, 'organizations', (o) => Date.parse(o.updated_at) / 1000);
      case '/api/v2/incremental/ticket_events.json':
        if (req.query.get('include') !== 'comment_events') return { status: 400, json: { error: 'comment events not asked for' } };
        return timeExport(req, allEvents(), 'ticket_events', (e) => e.timestamp);
      case '/api/v2/groups':
        return list(req, data.groups, 'groups');
      case '/api/v2/ticket_fields':
        return list(req, data.ticket_fields, 'ticket_fields');
      case '/api/v2/satisfaction_ratings':
        return list(req, data.satisfaction_ratings, 'satisfaction_ratings');
      default:
        return { status: 404, json: { error: 'InvalidEndpoint', description: 'Not found' } };
    }
  };

  return {
    subdomain: SUB,
    email: EMAIL,
    apiToken: API_TOKEN,
    oauthToken: OAUTH,
    handler,
    // A while later: 8 new tickets, 5 tickets answered (a new comment each),
    // 3 new users, an organization renamed, 4 new ratings.
    advance: () => {
      const now = Math.floor(Date.now() / 1000) - 600;
      for (let k = 1; k <= 8; k += 1) data.tickets.push(ticket(600 + k, now + 9 + k, now - 9000 + k * 1000));
      for (const id of [12, 77, 300, 451, 599]) {
        Object.assign(data.tickets[id - 1], { updated_at: iso(now + 20 + (id % 10)), status: 'pending' });
        data.extraComments.set(id, 1);
      }
      for (let k = 1; k <= 3; k += 1) data.users.push(user(250 + k, now + 40 + k));
      Object.assign(data.organizations[9], { name: 'Company 10 Ltd', updated_at: iso(now + 50) });
      for (let k = 0; k < 4; k += 1) data.satisfaction_ratings.push({ ...data.satisfaction_ratings[k], id: 9200 + k, ticket_id: 601 + k, created_at: iso(now + 60 + k), updated_at: iso(now + 60 + k) });
    },
    data: () => data,
    allEvents,
    auditsOf,
  };
};

module.exports = { createZendeskApi };
