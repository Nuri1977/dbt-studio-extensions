'use strict';
// Recorded Constant Contact V3 API for the tests, written by hand in the
// shape of Constant Contact's own V3 API reference
// (developer.constantcontact.com); NOT captured from a real account.
//
// - Token endpoint, POST https://authz.constantcontact.com/oauth2/default/v1/token:
//   grant_type=refresh_token and the refresh token in the form, the API key
//   and client secret as HTTP Basic sign-in; answers an access token
//   (expires_in 86400) and a new refresh token, and refuses the old one
//   afterwards (rotating refresh tokens).
// - https://api.cc.email/v3 with "Authorization: Bearer <access token>".
//   Errors are a list of { error_key, error_message }; 401 for a bad token,
//   429 { error_key: 'throttled' } once on the way.
// - GET /contacts: limit (1 to 500, default 50), status (default: all but
//   deleted; all includes deleted contacts with deleted_at), updated_after,
//   include (custom_fields, list_memberships, phone_numbers,
//   street_addresses, taggings, notes); next page as
//   _links.next.href = /v3/contacts?cursor=..., the cursor carrying the
//   filters (the link repeats no other parameter).
// - GET /contact_lists: limit (1 to 1000), include_membership_count, status;
//   { lists, lists_count }.
// - GET /contact_tags: { tags, _links }, the next link an internal path
//   (/contacts-service/v3/accounts/{id}/contact_tags?cursor=...), as the
//   reference shows; this recorded API gives 25 tags a page.
// - GET /contact_custom_fields: { custom_fields }.
// - GET /segments: { segments, _links }, the next link an internal path
//   (/v1/accounts/{id}/segments/?next=...), as the reference shows; 20 a page
//   here.
// - GET /emails: limit (1 to 500, default 50), after_date and before_date on
//   updated_at; most recently updated first; { campaigns, _links }.
// - GET /reports/summary_reports/email_campaign_summaries: limit (max 500);
//   most recently sent first; { bulk_email_campaign_summaries, _links }.

const ORIGIN = 'https://api.cc.email';
const AUTH_ORIGIN = 'https://authz.constantcontact.com';
const CLIENT_ID = 'sample-api-key-for-tests';
const CLIENT_SECRET = 'sample-client-secret-for-tests';
const FIRST_REFRESH = 'sample-refresh-token-for-tests-0';
const ACCOUNT = '1100465488172';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

// Constant Contact writes times to the second, with Z (campaigns with
// milliseconds).
const ts = (t) => (t === null || t === undefined ? null : new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z'));
const tsMs = (t) => new Date(t).toISOString();
const fail = (status, key, message) => ({ status, json: [{ error_key: key, error_message: message }] });
const uuid = (prefix, k) => `${prefix}${String(k).padStart(12, '0')}`;
const cursorOf = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fromCursor = (c) => {
  try {
    return JSON.parse(Buffer.from(String(c), 'base64url').toString());
  } catch (e) {
    return null;
  }
};

const LISTS = Array.from({ length: 12 }, (_, k) => uuid('0385bea0-83ee-11e5-', k));
const TAGS = Array.from({ length: 40 }, (_, k) => uuid('0169480a-24dc-11eb-', k));
const FIELDS = Array.from({ length: 8 }, (_, k) => uuid('9a8b7c6d-1111-11ee-', k));

const createConstantContactApi = () => {
  let data;
  let calls = 0;
  let refreshTokens = new Set([FIRST_REFRESH]);
  const accessTokens = new Set();
  let issued = 0;

  const makeContact = (k, created, updated, deleted) => ({
    contact_id: uuid('c0ffee00-0000-4000-', k),
    email_address: {
      address: `person${k}@example.com`,
      permission_to_send: k % 10 === 3 ? 'unsubscribed' : k % 2 ? 'explicit' : 'implicit',
      created_at: ts(created),
      updated_at: ts(updated),
      opt_in_source: 'Contact',
      opt_in_date: ts(created),
      ...(k % 10 === 3 ? { opt_out_source: 'Contact', opt_out_date: ts(updated), opt_out_reason: 'Too many emails' } : {}),
      confirm_status: k % 2 ? 'confirmed' : 'off',
    },
    first_name: `First${k}`,
    last_name: `Last${k}`,
    ...(k % 3 === 0 ? { job_title: 'Owner', company_name: `Shop ${k}` } : {}),
    ...(k % 5 === 0 ? { birthday_month: 1 + (k % 12), birthday_day: 1 + (k % 28), anniversary: '2006-11-15' } : {}),
    create_source: k % 4 ? 'Contact' : 'Account',
    update_source: 'Account',
    created_at: ts(created),
    updated_at: ts(updated),
    ...(deleted ? { deleted_at: ts(updated) } : {}),
    _sub: {
      custom_fields: k % 4 === 0 ? [{ custom_field_id: FIELDS[k % 8], value: `value ${k}` }] : [],
      list_memberships: [LISTS[k % 10], ...(k % 3 === 0 ? [LISTS[10]] : [])],
      taggings: k % 6 === 0 ? [TAGS[k % 40]] : [],
      phone_numbers: k % 7 === 0 ? [{ phone_number_id: uuid('aaaa0000-0000-4000-', k), phone_number: `+1206555${String(k % 10000).padStart(4, '0')}`, kind: 'mobile', created_at: ts(created), updated_at: ts(updated) }] : [],
      street_addresses: k % 8 === 0 ? [{ street_address_id: uuid('bbbb0000-0000-4000-', k), kind: 'work', street: `${k} Main St`, city: 'Waltham', state: 'MA', postal_code: '02451', country: 'United States', created_at: ts(created), updated_at: ts(updated) }] : [],
      notes: k % 9 === 0 ? [{ note_id: uuid('cccc0000-0000-4000-', k), created_at: ts(updated), content: 'Met at the fair' }] : [],
    },
  });

  const makeCampaign = (k, created, updated, status) => ({
    campaign_id: uuid('fa342848-edb6-477e-', k),
    created_at: tsMs(created),
    current_status: status,
    name: `Newsletter ${k}`,
    type: 'NEWSLETTER',
    type_code: '10',
    updated_at: tsMs(updated),
  });

  const makeSummary = (c, sentAt, k) => ({
    campaign_id: c.campaign_id,
    campaign_type: 'Newsletter',
    last_sent_date: tsMs(sentAt),
    unique_counts: { sends: 100 + k, opens: 40 + (k % 30), clicks: 5 + (k % 9), forwards: k % 3, optouts: k % 4, abuse: k % 50 === 0 ? 1 : 0, bounces: 2 + (k % 5), not_opened: 60 + k - (k % 30) },
  });

  const build = () => {
    // 1,300 contacts, one changed every 2 hours from 2025; the 60 oldest last
    // changed in 2024; every 50th contact deleted.
    const contacts = Array.from({ length: 1300 }, (_, k) => {
      const updated = T0 + (k - 60) * 2 * HOUR + 7 * 60 * 1000;
      return makeContact(k, updated - 10 * DAY, updated, k % 50 === 49);
    });
    const lists = LISTS.map((id, k) => ({
      list_id: id,
      name: ['Newsletter', 'Customers', 'Leads', 'Events', 'VIP', 'Wholesale', 'Retail', 'Partners', 'Press', 'Staff', 'Gold members', 'Old import'][k],
      ...(k % 3 === 0 ? { description: `List ${k}` } : {}),
      favorite: k === 0,
      created_at: ts(T0 - (100 - k) * DAY),
      updated_at: ts(T0 + k * DAY),
      membership_count: 100 + k,
      ...(k === 11 ? { deleted_at: ts(T0 + 20 * DAY) } : {}),
    }));
    const tags = TAGS.map((id, k) => ({ tag_id: id, name: `tag ${k}`, ...(k % 5 === 0 ? { tag_source: 'ESTY' } : {}), created_at: ts(T0 - (60 - k) * DAY), updated_at: ts(T0 + k * HOUR) }));
    const customFields = FIELDS.map((id, k) => ({
      custom_field_id: id,
      label: `Field ${k}`,
      name: `field_${k}`,
      type: k === 0 ? 'date' : k === 1 ? 'single_select' : 'string',
      ...(k === 0 ? { metadata: { display_format: 'MM/DD/YYYY' }, version: 1 } : {}),
      created_at: ts(T0 - (30 - k) * DAY),
      updated_at: ts(T0 + k * DAY),
    }));
    const segments = Array.from({ length: 30 }, (_, k) => ({ name: `Segment ${k}`, segment_id: 100 + k, created_at: tsMs(T0 - (40 - k) * DAY), edited_at: tsMs(T0 + k * DAY) }));
    // 140 campaigns, one changed a day from 2025; the 20 oldest last
    // changed in 2024; most are sent (Done) and have a summary.
    const campaigns = Array.from({ length: 140 }, (_, k) => {
      const updated = T0 + (k - 20) * DAY + 9 * HOUR;
      return makeCampaign(k, updated - 2 * DAY, updated, k % 10 === 4 ? 'Draft' : k % 10 === 7 ? 'Removed' : 'Done');
    });
    const summaries = campaigns.map((c, k) => (c.current_status === 'Done' ? makeSummary(c, Date.parse(c.updated_at) - HOUR, k) : null)).filter(Boolean);
    data = { contacts, lists, tags, customFields, segments, campaigns, summaries };
  };
  build();

  const token = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed.' } };
    const b = req.body || {};
    if (b.grant_type !== 'refresh_token') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'The authorization grant type is not supported.' } };
    if (!refreshTokens.has(b.refresh_token)) return { status: 400, json: { error: 'invalid_grant', error_description: 'The refresh token is invalid or expired.' } };
    refreshTokens.delete(b.refresh_token);
    issued += 1;
    const next = `sample-refresh-token-for-tests-${issued}`;
    refreshTokens.add(next);
    const access = `sample-access-token-for-tests-${issued}`;
    accessTokens.add(access);
    return { json: { token_type: 'Bearer', expires_in: 86400, access_token: access, scope: 'contact_data campaign_data offline_access', refresh_token: next } };
  };

  const limitOf = (req, def, max) => {
    const raw = req.query.get('limit');
    const limit = raw === null ? def : Number(raw);
    return Number.isInteger(limit) && limit >= 1 && limit <= max ? limit : null;
  };
  const time = (raw) => (raw === null ? null : Date.parse(raw));
  const strip = (c, include) => {
    const { _sub, ...rest } = c;
    const out = { ...rest };
    for (const k of include) out[k] = _sub[k];
    return out;
  };

  const contactsPage = (req) => {
    let opts;
    if (req.query.has('cursor')) {
      opts = fromCursor(req.query.get('cursor'));
      if (!opts) return fail(400, 'contacts.api.bad.request', 'The cursor is not valid.');
    } else {
      const limit = limitOf(req, 50, 500);
      if (limit === null) return fail(400, 'contacts.api.bad.request', 'limit must be between 1 and 500.');
      const status = req.query.get('status');
      if (status && !['all', 'active', 'deleted', 'not_set', 'pending_confirmation', 'temp_hold', 'unsubscribed'].includes(status)) return fail(400, 'contacts.api.bad.request', 'status is not valid.');
      const after = req.query.get('updated_after');
      if (after !== null && Number.isNaN(time(after))) return fail(400, 'contacts.api.bad.request', 'updated_after must be an ISO-8601 date-time.');
      const include = (req.query.get('include') || '').split(',').filter(Boolean);
      const allowed = ['custom_fields', 'list_memberships', 'phone_numbers', 'street_addresses', 'taggings', 'notes'];
      if (include.some((x) => !allowed.includes(x))) return fail(400, 'contacts.api.bad.request', 'include is not valid.');
      opts = { limit, status, after, include, offset: 0 };
    }
    let rows = data.contacts;
    if (opts.status !== 'all') rows = rows.filter((c) => !c.deleted_at);
    if (opts.after) rows = rows.filter((c) => Date.parse(c.updated_at) > time(opts.after));
    const out = { contacts: rows.slice(opts.offset, opts.offset + opts.limit).map((c) => strip(c, opts.include)) };
    if (opts.offset + opts.limit < rows.length) out._links = { next: { href: `/v3/contacts?cursor=${cursorOf({ ...opts, offset: opts.offset + opts.limit })}` } };
    return { json: out };
  };

  const handler = (req) => {
    if (req.method === 'POST' && req.path === '/oauth2/default/v1/token') return token(req);
    const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!accessTokens.has(bearer)) return fail(401, 'unauthorized', 'The access token used is invalid.');
    calls += 1;
    if (calls === 6) return fail(429, 'throttled', 'Too Many Requests');
    if (req.method !== 'GET') return fail(405, 'method.not.allowed', 'Method not allowed.');
    const p = req.path.replace(/^\/v3/, '');
    if (p === '/contacts') return contactsPage(req);
    if (p === '/contact_lists') {
      const limit = limitOf(req, 1000, 1000);
      if (limit === null) return fail(400, 'lists.api.bad.request', 'limit must be between 1 and 1000.');
      const status = (req.query.get('status') || 'active').split(',');
      const rows = data.lists.filter((l) => status.includes('all') || (status.includes('deleted') ? !!l.deleted_at : !l.deleted_at));
      const counts = req.query.get('include_membership_count');
      const out = { lists: rows.slice(0, limit).map(({ membership_count: m, ...l }) => (counts ? { ...l, membership_count: m } : l)) };
      if (req.query.get('include_count') === 'true') out.lists_count = rows.length;
      return { json: out };
    }
    if (p === '/contact_tags') return { status: 404, json: [{ error_key: 'not_found', error_message: 'Not found' }] }; // only the internal next path below, or the public path with no cursor
    if (p === '/contact_custom_fields') return { json: { custom_fields: data.customFields } };
    if (p === '/segments' || p === '/segments/') {
      const limit = limitOf(req, 1000, 1000);
      if (limit === null) return fail(400, 'segments.api.bad.request', 'limit is not valid.');
      const from = req.query.has('next') ? fromCursor(req.query.get('next')).offset : 0;
      const rows = data.segments.slice().sort((a, b) => (a.edited_at < b.edited_at ? 1 : -1));
      const size = Math.min(limit, 20);
      const out = { segments: rows.slice(from, from + size) };
      if (from + size < rows.length) out._links = { next: { href: `/v1/accounts/${ACCOUNT}/segments/?next=${cursorOf({ offset: from + size })}` } };
      return { json: out };
    }
    if (p === '/emails') {
      const limit = limitOf(req, 50, 500);
      if (limit === null) return fail(400, 'emails.api.bad.request', 'limit must be between 1 and 500.');
      const after = req.query.get('after_date');
      if (after !== null && Number.isNaN(time(after))) return fail(400, 'emails.api.bad.request', 'after_date must be an ISO-8601 date-time.');
      const rows = data.campaigns.filter((c) => after === null || Date.parse(c.updated_at) > time(after)).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
      return { json: { campaigns: rows.slice(0, limit), _links: {} } };
    }
    if (p === '/reports/summary_reports/email_campaign_summaries') {
      const limit = req.query.has('next') ? fromCursor(req.query.get('next')).limit : limitOf(req, 50, 500);
      if (limit === null) return fail(400, 'reports.api.bad.request', 'limit must be between 1 and 500.');
      const from = req.query.has('next') ? fromCursor(req.query.get('next')).offset : 0;
      const rows = data.summaries.slice().sort((a, b) => (a.last_sent_date < b.last_sent_date ? 1 : -1));
      const out = { bulk_email_campaign_summaries: rows.slice(from, from + limit) };
      if (from + limit < rows.length) out._links = { next: { href: `/v3/reports/summary_reports/email_campaign_summaries?next=${cursorOf({ offset: from + limit, limit })}&limit=${limit}` } };
      return { json: out };
    }
    return fail(404, 'not_found', 'Not found');
  };

  // The tags list: the public path, and the internal path its next links use.
  const withTags = (req) => {
    const p = req.path.replace(/^\/v3/, '');
    const internal = req.path === `/contacts-service/v3/accounts/${ACCOUNT}/contact_tags`;
    if (p !== '/contact_tags' && !internal) return handler(req);
    if (req.method === 'POST') return handler(req);
    const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!accessTokens.has(bearer)) return fail(401, 'unauthorized', 'The access token used is invalid.');
    calls += 1;
    if (calls === 6) return fail(429, 'throttled', 'Too Many Requests');
    const cursor = req.query.get('cursor');
    const opts = cursor ? fromCursor(cursor) : { offset: 0, limit: limitOf(req, 50, 500) };
    if (!opts || opts.limit === null) return fail(400, 'tags.api.bad.request', 'limit or cursor is not valid.');
    const size = Math.min(opts.limit, 25);
    const out = { tags: data.tags.slice(opts.offset, opts.offset + size) };
    if (opts.offset + size < data.tags.length) out._links = { next: { href: `/contacts-service/v3/accounts/${ACCOUNT}/contact_tags?cursor=${cursorOf({ offset: opts.offset + size, limit: opts.limit })}` } };
    return { json: out };
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: FIRST_REFRESH,
    validRefreshTokens: () => [...refreshTokens],
    tokenHandler: handler,
    handler: withTags,
    // Two new contacts, one changed and one deleted; a new list and tag; a
    // new campaign and a draft sent (with its summary).
    advance: () => {
      const now = Date.now();
      data.contacts.push(makeContact(1300, now - 3 * HOUR, now - 3 * HOUR, false), makeContact(1301, now - 2 * HOUR, now - 2 * HOUR, false));
      const changed = data.contacts[500];
      Object.assign(changed, { job_title: 'Manager', updated_at: ts(now - HOUR) });
      const gone = data.contacts[600];
      Object.assign(gone, { updated_at: ts(now - 30 * 60 * 1000), deleted_at: ts(now - 30 * 60 * 1000) });
      data.lists.push({ ...data.lists[1], list_id: uuid('0385bea0-83ee-11e5-', 12), name: 'Winter sale', created_at: ts(now - HOUR), updated_at: ts(now - HOUR) });
      data.tags.push({ tag_id: uuid('0169480a-24dc-11eb-', 40), name: 'tag 40', created_at: ts(now - HOUR), updated_at: ts(now - HOUR) });
      data.campaigns.push(makeCampaign(140, now - 5 * HOUR, now - 4 * HOUR, 'Draft'));
      const sent = data.campaigns[134];
      Object.assign(sent, { current_status: 'Done', updated_at: tsMs(now - 2 * HOUR) });
      data.summaries.push(makeSummary(sent, now - 2 * HOUR, 134));
    },
  };
};

module.exports = { createConstantContactApi, ORIGIN, AUTH_ORIGIN };
