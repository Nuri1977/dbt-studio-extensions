'use strict';
// Recorded Intercom REST API for the tests (version 2.19): admins, teams,
// tags, companies, contacts and conversations in the shape of Intercom's API
// reference, served the way the endpoints answer: /me, lists, the companies
// scroll (scroll_param until an empty page), and POST searches with a query,
// a sort and pagination.starting_after in the body (pages of at most 150), a
// bearer token, the Intercom-Version header, and one 429. Not captured from a
// real workspace.

const TOKEN = 'dG9rOnJlY29yZGVkOjE6MDAwMDAwMDA=';
const T0 = Date.parse('2025-01-01T00:00:00Z') / 1000;
const HOUR = 3600;

const admin = (i) => ({ type: 'admin', id: String(5000 + i), name: `Agent ${i}`, email: `agent${i}@example.com`, job_title: i === 1 ? 'Head of support' : 'Support', away_mode_enabled: i === 8, away_mode_reassign: false, has_inbox_seat: i !== 7, team_ids: [i % 3 ? '600' : '601'], avatar: { type: 'avatar', image_url: null }, email_verified: true });
const company = (i) => ({ type: 'company', id: `c0ffee${String(i).padStart(18, '0')}`, company_id: `acct-${i}`, app_id: 'abc123', name: `Company ${i}`, website: `https://company${i}.example.com`, industry: ['Software', 'Retail', 'Finance'][i % 3], size: 10 * (i % 20), monthly_spend: (i * 49) % 1000, session_count: i * 3, user_count: 1 + (i % 9), plan: i % 4 ? { type: 'plan', id: '1', name: 'Pro' } : {}, remote_created_at: T0 - 86400 * i, last_request_at: T0 + i * HOUR * 50, created_at: T0 + i * HOUR, updated_at: T0 + i * HOUR * 2, custom_attributes: { tier: i % 2 ? 'gold' : 'silver' }, tags: { type: 'tag.list', tags: i % 5 ? [] : [{ type: 'tag', id: '700', name: 'VIP' }] }, segments: { type: 'segment.list', segments: [] }, notes: [] });
const contact = (i, updated) => {
  const created = T0 + i * 10 * HOUR;
  return {
    type: 'contact', id: `6611${String(i).padStart(20, '0')}`, workspace_id: 'abc123', external_id: i % 4 ? `user-${i}` : null, role: i % 6 ? 'user' : 'lead', email: `contact${i}@example.com`, phone: null, name: `Contact ${i}`, avatar: null, owner_id: i % 3 ? 5001 + (i % 8) : null,
    social_profiles: { type: 'list', data: [] }, has_hard_bounced: i % 97 === 0, marked_email_as_spam: false, unsubscribed_from_emails: i % 11 === 0, created_at: created, updated_at: updated || created + (i % 5) * HOUR, signed_up_at: i % 6 ? created : null, last_seen_at: created + 2 * HOUR, last_replied_at: null, last_contacted_at: created + HOUR, last_email_opened_at: null, last_email_clicked_at: null, language_override: null,
    browser: 'chrome', browser_version: '131.0', browser_language: 'en', os: 'macOS', location: { type: 'location', country: 'North Macedonia', region: 'Skopje', city: 'Skopje', country_code: 'MKD', continent_code: 'EU' },
    custom_attributes: { plan: i % 2 ? 'pro' : 'free' }, tags: { type: 'list', data: i % 5 ? [] : [{ type: 'tag', id: '700', url: '/tags/700' }], url: `/contacts/${i}/tags`, total_count: i % 5 ? 0 : 1, has_more: false }, notes: { type: 'list', data: [], url: '', total_count: 0, has_more: false }, companies: { type: 'list', data: [{ type: 'company', id: company(1 + (i % 180)).id, url: '' }], url: '', total_count: 1, has_more: false },
  };
};
const conversation = (i, updated) => {
  const created = T0 + i * 16 * HOUR;
  return {
    type: 'conversation', id: String(900000 + i), title: i % 3 ? null : `Question ${i}`, created_at: created, updated_at: updated || created + (i % 7) * HOUR, waiting_since: i % 4 ? null : created + HOUR, snoozed_until: null, open: i % 4 === 0, state: i % 4 === 0 ? 'open' : 'closed', read: true, priority: i % 10 === 0 ? 'priority' : 'not_priority', admin_assignee_id: 5001 + (i % 8), team_assignee_id: i % 3 ? '600' : null,
    tags: { type: 'tag.list', tags: i % 6 ? [] : [{ type: 'tag', id: '701', name: 'Billing', applied_at: created, applied_by: { type: 'admin', id: '5001' } }] }, conversation_rating: i % 5 ? null : { rating: 5, remark: 'Thanks', created_at: created + 3 * HOUR, contact: { type: 'contact', id: contact(i).id }, teammate: { type: 'admin', id: '5001' } },
    source: { type: 'conversation', id: String(400000 + i), delivered_as: 'customer_initiated', subject: '', body: `<p>Help with ${i}</p>`, author: { type: 'user', id: contact(1 + (i % 700)).id, name: `Contact ${1 + (i % 700)}`, email: `contact${1 + (i % 700)}@example.com` }, attachments: [], url: null, redacted: false },
    contacts: { type: 'contact.list', contacts: [{ type: 'contact', id: contact(1 + (i % 700)).id, external_id: null }] }, teammates: { type: 'admin.list', teammates: [] }, custom_attributes: { Channel: 'Messenger' }, first_contact_reply: null, sla_applied: null,
    statistics: { type: 'conversation_statistics', time_to_assignment: 0, time_to_admin_reply: 300 + i, median_time_to_reply: 400, count_reopens: 0, count_conversation_parts: 4 }, conversation_parts: { type: 'conversation_part.list', conversation_parts: [], total_count: 4 }, linked_objects: { type: 'list', data: [], total_count: 0, has_more: false }, ai_agent_participated: i % 8 === 0, ai_agent: null,
  };
};

const createIntercomApi = () => {
  let data;
  let calls = 0;
  const build = () => {
    data = { admins: Array.from({ length: 8 }, (_, k) => admin(k + 1)), companies: Array.from({ length: 180 }, (_, k) => company(k + 1)), contacts: Array.from({ length: 700 }, (_, k) => contact(k + 1)), conversations: Array.from({ length: 420 }, (_, k) => conversation(k + 1)) };
  };
  build();
  const enc = (n) => Buffer.from(`WzE3MzU${n}`).toString('base64');
  const dec = (s) => Number(Buffer.from(s, 'base64').toString().slice(7));

  const search = (req, rows) => {
    const b = req.body || {};
    const q = b.query || {};
    if (q.field !== 'updated_at' || q.operator !== '>' || typeof q.value !== 'number') return { status: 400, json: { type: 'error.list', request_id: 'r1', errors: [{ code: 'parameter_invalid', message: 'Invalid query' }] } };
    if (b.pagination && 'starting_after' in b.pagination && typeof b.pagination.starting_after !== 'string') return { status: 400, json: { type: 'error.list', errors: [{ code: 'parameter_invalid', message: 'starting_after must be a string' }] } };
    const per = Math.min(Number((b.pagination || {}).per_page || 50), 150);
    const all = rows.filter((r) => r.updated_at > q.value).sort((x, y) => x.updated_at - y.updated_at || (x.id < y.id ? -1 : 1));
    const from = b.pagination && b.pagination.starting_after ? dec(b.pagination.starting_after) : 0;
    const page = all.slice(from, from + per);
    const more = from + per < all.length;
    return { json: { type: 'list', data: page, total_count: all.length, pages: { type: 'pages', page: Math.floor(from / per) + 1, per_page: per, total_pages: Math.ceil(all.length / per), ...(more ? { next: { page: Math.floor(from / per) + 2, starting_after: enc(from + per) } } : {}) } } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { type: 'error.list', request_id: 'r0', errors: [{ code: 'unauthorized', message: 'Access Token Invalid' }] } };
    if (req.headers['intercom-version'] !== '2.19') return { status: 400, json: { type: 'error.list', errors: [{ code: 'intercom_version_invalid', message: 'Requested resource is not available in current API version.' }] } };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1', 'x-ratelimit-remaining': '0' }, json: { type: 'error.list', errors: [{ code: 'rate_limit_exceeded', message: 'Exceeded rate limit of 10000 in 60_seconds' }] } };
    switch (`${req.method} ${req.path}`) {
      case 'GET /me':
        return { json: { ...admin(1), app: { type: 'app', id_code: 'abc123', name: 'Rosetta', region: 'US', timezone: 'Europe/Skopje', created_at: T0 - 86400 * 400, identity_verification: false } } };
      case 'GET /admins':
        return { json: { type: 'admin.list', admins: data.admins } };
      case 'GET /teams':
        return { json: { type: 'team.list', teams: [{ type: 'team', id: '600', name: 'Support', admin_ids: [5001, 5002, 5004], admin_priority_level: { primary_admin_ids: [5001], secondary_admin_ids: [] } }, { type: 'team', id: '601', name: 'Billing', admin_ids: [5003, 5006], admin_priority_level: null }, { type: 'team', id: '602', name: 'Escalations', admin_ids: [], admin_priority_level: null }] } };
      case 'GET /tags':
        return { json: { type: 'list', data: Array.from({ length: 12 }, (_, k) => ({ type: 'tag', id: String(700 + k), name: ['VIP', 'Billing', 'Bug', 'Feature request'][k % 4] + (k > 3 ? ` ${k}` : ''), applied_at: T0, applied_by: { type: 'admin', id: '5001' } })) } };
      case 'GET /companies/scroll': {
        // Pages of 50; a scroll_param that ends in an empty page.
        const from = req.query.get('scroll_param') ? Number(req.query.get('scroll_param').split('-')[1]) : 0;
        return { json: { type: 'list', data: data.companies.slice(from, from + 50), pages: null, total_count: null, scroll_param: `25b649f7-${from + 50}` } };
      }
      case 'POST /contacts/search':
        return search(req, data.contacts);
      case 'POST /conversations/search':
        return search(req, data.conversations);
      default:
        return { status: 404, json: { type: 'error.list', errors: [{ code: 'not_found', message: 'Resource Not Found' }] } };
    }
  };

  return {
    token: TOKEN,
    handler,
    reset: build,
    // 4 new and 3 changed contacts, 2 new and 5 changed conversations, a new company.
    advance: () => {
      const now = Math.floor(Date.now() / 1000) - 120;
      for (let k = 1; k <= 4; k += 1) data.contacts.push(contact(700 + k, now + k));
      for (const i of [3, 30, 300]) Object.assign(data.contacts[i - 1], { updated_at: now + 10 + i, custom_attributes: { plan: 'enterprise' } });
      for (let k = 1; k <= 2; k += 1) data.conversations.push(conversation(420 + k, now + 20 + k));
      for (const i of [4, 8, 12, 16, 20]) Object.assign(data.conversations[i - 1], { updated_at: now + 30 + i, state: 'closed', open: false });
      data.companies.push(company(181));
    },
  };
};

module.exports = { createIntercomApi, TOKEN };
