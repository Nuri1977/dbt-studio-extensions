'use strict';
// Recorded Calendly API v2 for the tests, written by hand in the shape of
// Calendly's API reference (developer.calendly.com/api-docs). NOT captured
// from a real account: every record here is made-up sample data.
//
// https://api.calendly.com, a personal access token as a Bearer token.
// GET /users/me answers { resource: {...} }. Lists answer
// { collection: [...], pagination: { count, next_page, previous_page,
// next_page_token, previous_page_token } }; next_page is the whole address of
// the next page (with page_token) and null on the last page. count is 1 to
// 100 (1 to 1000 for the activity log), default 20. Resources are named by
// their URI (https://api.calendly.com/scheduled_events/<uuid> ...), times are
// ISO text with microseconds and Z.
//   /organization_memberships   organization or user, role, email
//   /groups                     organization (required)
//   /event_types                organization or user (one is required), sort
//                               name|position|created_at|updated_at:asc|desc
//   /scheduled_events           organization or user, min_start_time,
//                               max_start_time, status, sort start_time:asc|desc
//   /scheduled_events/{uuid}/invitees   status, sort created_at:asc|desc
//   /routing_forms              organization (required), sort created_at
//   /routing_form_submissions   form (required), sort created_at
//   /activity_log_entries       organization (required), min_occurred_at
//                               (strictly after), sort occurred_at:asc|desc
// Organization-wide lists need an owner or admin; this token is an admin's.
// The error bodies { title, message, details } and the 429 answer (with the
// X-RateLimit-* headers and no Retry-After) follow what Calendly's reference
// shows of them; their exact wording is assumed.

const TOKEN = 'recorded-calendly-token';
const API = 'https://api.calendly.com';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const ORG = `${API}/organizations/ORGREC000000001`;

// ISO text the way Calendly writes it: microseconds and Z.
const iso = (ms) => new Date(ms).toISOString().replace(/Z$/, '000Z');
const pad = (k, n = 4) => String(k).padStart(n, '0');
const fail = (status, title, message, details) => ({ status, json: { title, message, ...(details ? { details } : {}) } });

const createCalendlyApi = () => {
  let data;
  let calls = 0;
  let limited = 0;

  const userObj = (k) => ({
    uri: `${API}/users/USRREC${pad(k, 9)}`,
    name: `Member ${k}`,
    slug: `member-${k}`,
    email: `member${k}@example.com`,
    scheduling_url: `https://calendly.com/member-${k}`,
    timezone: k % 3 ? 'Europe/Skopje' : 'America/New_York',
    avatar_url: null,
    locale: 'en',
    time_notation: k % 2 ? '24h' : '12h',
    created_at: iso(T0 - (400 - k) * DAY),
    updated_at: iso(T0 - (100 - k) * DAY),
  });

  const me = () => ({ ...userObj(0), name: 'Rosetta Admin', email: 'admin@example.com', current_organization: ORG, resource_type: 'User' });

  const membership = (k) => ({
    uri: `${API}/organization_memberships/MEMREC${pad(k, 9)}`,
    role: k === 0 ? 'owner' : k < 3 ? 'admin' : 'user',
    user: k === 0 ? { ...userObj(0), name: 'Rosetta Admin', email: 'admin@example.com' } : userObj(k),
    organization: ORG,
    created_at: iso(T0 - (300 - k) * DAY),
    updated_at: iso(T0 - (50 - k) * DAY),
  });

  const eventType = (k) => ({
    uri: `${API}/event_types/ETREC${pad(k, 10)}`,
    name: ['Intro call', 'Demo', 'Onboarding', 'Support session', 'Team sync'][k % 5] + (k >= 5 ? ` ${k}` : ''),
    active: k % 7 !== 6,
    admin_managed: k % 4 === 0,
    booking_method: k % 5 === 4 ? 'poll' : 'instant',
    slug: `event-${k}`,
    scheduling_url: `https://calendly.com/member-${k % 12}/event-${k}`,
    duration: [15, 30, 45, 60][k % 4],
    duration_options: k % 3 === 0 ? [15, 30] : null,
    start_time_increment: 15,
    before_buffer: k % 2 ? 5 : 0,
    after_buffer: k % 2 ? 10 : 0,
    kind: k % 5 === 4 ? 'group' : 'solo',
    pooling_type: k % 6 === 5 ? 'round_robin' : null,
    type: 'StandardEventType',
    color: '#0069ff',
    created_at: iso(T0 - (200 - k * 5) * DAY),
    updated_at: iso(T0 - (20 - k) * DAY),
    deleted_at: null,
    internal_note: k % 4 === 1 ? 'Ask about their warehouse' : null,
    description_plain: `Event type ${k}`,
    description_html: `<p>Event type ${k}</p>`,
    profile: { type: 'User', name: `Member ${k % 12}`, owner: `${API}/users/USRREC${pad(k % 12, 9)}` },
    secret: k % 9 === 8,
    is_paid: k % 10 === 7,
    position: k,
    locale: 'en',
    locations: [{ kind: k % 2 ? 'zoom_conference' : 'google_conference' }],
    custom_questions: [{ name: 'What would you like to discuss?', type: 'text', position: 0, enabled: true, required: false, answer_choices: [], include_other: false, uuid: `q-${k}` }],
  });

  // Every event belongs to one member (k % 12); 20 started before 2025.
  const event = (k, startMs, extra = {}) => {
    const host = k % 12;
    const group = k % 10 === 4;
    const canceled = k % 25 === 24;
    const invitees = group ? 3 : 1;
    return {
      uri: `${API}/scheduled_events/EVREC${pad(k, 10)}`,
      name: group ? 'Team sync' : 'Intro call',
      meeting_notes_plain: k % 15 === 0 ? 'Bring the export' : null,
      meeting_notes_html: k % 15 === 0 ? '<p>Bring the export</p>' : null,
      status: canceled ? 'canceled' : 'active',
      start_time: iso(startMs),
      end_time: iso(startMs + 30 * 60 * 1000),
      event_type: `${API}/event_types/ETREC${pad(k % 15, 10)}`,
      location: { type: 'zoom', location: `https://zoom.us/j/${100000 + k}`, additional_info: null },
      invitees_counter: { total: invitees, active: canceled ? 0 : invitees, limit: group ? 10 : 1 },
      created_at: iso(startMs - 3 * DAY),
      updated_at: iso(startMs - 3 * DAY + HOUR),
      event_memberships: [{ user: `${API}/users/USRREC${pad(host, 9)}`, user_email: `member${host}@example.com`, user_name: `Member ${host}`, buffered_start_time: iso(startMs), buffered_end_time: iso(startMs + 30 * 60 * 1000) }],
      event_guests: k % 8 === 0 ? [{ email: `guest${k}@example.org`, created_at: iso(startMs - 3 * DAY), updated_at: iso(startMs - 3 * DAY) }] : [],
      calendar_event: { kind: 'google', external_id: `gcal-${k}` },
      ...(canceled ? { cancellation: { canceled_by: 'Invitee', reason: 'Conflict', canceler_type: 'invitee', created_at: iso(startMs - DAY) } } : {}),
      host,
      ...extra,
    };
  };

  const invitee = (ev, i) => {
    const k = Number(ev.uri.slice(-10));
    const createdMs = Date.parse(ev.created_at) + i * 60000;
    return {
      uri: `${ev.uri}/invitees/INVREC${pad(k, 6)}${i}`,
      email: `invitee${k}_${i}@example.org`,
      first_name: null,
      last_name: null,
      name: `Invitee ${k}-${i}`,
      status: ev.status === 'canceled' ? 'canceled' : 'active',
      questions_and_answers: [{ question: 'What would you like to discuss?', answer: `Topic ${k % 7}`, position: 0 }],
      timezone: 'Europe/Berlin',
      event: ev.uri,
      created_at: iso(createdMs),
      updated_at: iso(createdMs + 60000),
      tracking: { utm_campaign: k % 4 === 0 ? 'winter' : null, utm_source: k % 4 === 0 ? 'newsletter' : null, utm_medium: k % 4 === 0 ? 'email' : null, utm_content: null, utm_term: null, salesforce_uuid: null },
      text_reminder_number: null,
      rescheduled: k % 30 === 7,
      old_invitee: null,
      new_invitee: null,
      cancel_url: `https://calendly.com/cancellations/INVREC${pad(k, 6)}${i}`,
      reschedule_url: `https://calendly.com/reschedulings/INVREC${pad(k, 6)}${i}`,
      routing_form_submission: null,
      payment: null,
      no_show: k % 20 === 3 ? { uri: `${API}/invitee_no_shows/NS${k}`, created_at: iso(Date.parse(ev.end_time) + HOUR) } : null,
      reconfirmation: null,
      scheduling_method: null,
      invitee_scheduled_by: null,
      ...(ev.status === 'canceled' ? { cancellation: ev.cancellation } : {}),
    };
  };

  const routingForm = (k) => ({
    uri: `${API}/routing_forms/RFREC${pad(k, 10)}`,
    organization: ORG,
    name: ['Demo request', 'Support triage', 'Partner intake'][k],
    status: k === 2 ? 'draft' : 'published',
    questions: [
      { uuid: `rfq-${k}-1`, name: 'Company size', type: 'select', required: true, answer_choices: ['1-10', '11-50', '51+'] },
      { uuid: `rfq-${k}-2`, name: 'Email', type: 'email', required: true, answer_choices: null },
    ],
    created_at: iso(T0 + k * DAY),
    updated_at: iso(T0 + k * DAY + HOUR),
  });

  const submission = (form, k) => ({
    uri: `${API}/routing_form_submissions/RFSREC${pad(k, 9)}`,
    routing_form: form.uri,
    questions_and_answers: [{ question_uuid: `${form.uri.slice(-1)}-1`, question: 'Company size', answer: ['1-10', '11-50', '51+'][k % 3] }, { question_uuid: `${form.uri.slice(-1)}-2`, question: 'Email', answer: `lead${k}@example.org` }],
    tracking: { utm_campaign: null, utm_source: k % 2 ? 'ads' : null, utm_medium: null, utm_content: null, utm_term: null, salesforce_uuid: null },
    result: k % 5 === 0 ? { type: 'custom_message', value: 'We will be in touch' } : { type: 'event_type', value: `${API}/event_types/ETREC${pad(1, 10)}` },
    submitter: k % 5 === 0 ? null : `${API}/scheduled_events/EVREC${pad(k, 10)}/invitees/INVREC${pad(k, 6)}0`,
    submitter_type: k % 5 === 0 ? null : 'Invitee',
    created_at: iso(T0 + 5 * DAY + k * 7 * HOUR),
    updated_at: iso(T0 + 5 * DAY + k * 7 * HOUR),
  });

  const entry = (k, atMs) => ({
    occurred_at: iso(atMs),
    details: { event_type: { uri: `${API}/event_types/ETREC${pad(k % 15, 10)}` } },
    fully_qualified_name: ['User.Login', 'EventType.Update', 'Organization.Invite', 'User.Login'][k % 4],
    uri: `${API}/activity_log_entries/ALEREC${pad(k, 8)}`,
    namespace: ['User', 'EventType', 'Organization', 'User'][k % 4],
    action: ['Login', 'Update', 'Invite', 'Login'][k % 4],
    actor: { type: 'User', uri: `${API}/users/USRREC${pad(k % 12, 9)}`, organization: { uri: ORG, role: k % 12 === 0 ? 'Owner' : 'User' }, group: null, display_name: `Member ${k % 12}`, alternative_identifier: `member${k % 12}@example.com` },
    organization: ORG,
  });

  const build = () => {
    const events = [];
    // 20 events in December 2024, before the start date.
    for (let k = 0; k < 20; k += 1) events.push(event(1000 + k, Date.parse('2024-12-01T09:00:00Z') + k * DAY));
    // 240 events every 10 hours from January 2025.
    for (let k = 0; k < 240; k += 1) events.push(event(k, T0 + 9 * HOUR + k * 10 * HOUR));
    const forms = [0, 1, 2].map(routingForm);
    const submissions = [];
    // 25 submissions for the first form, 10 for the second, none for the draft.
    for (let k = 0; k < 35; k += 1) submissions.push(submission(forms[k < 25 ? 0 : 1], k));
    data = {
      memberships: Array.from({ length: 12 }, (_, k) => membership(k)),
      groups: [
        { uri: `${API}/groups/GRPREC000000001`, name: 'Sales Team', organization: ORG, created_at: iso(T0 - 90 * DAY), updated_at: iso(T0 - 9 * DAY), member_count: 5 },
        { uri: `${API}/groups/GRPREC000000002`, name: 'Support', organization: ORG, created_at: iso(T0 - 80 * DAY), updated_at: iso(T0 - 8 * DAY), member_count: 4 },
        { uri: `${API}/groups/GRPREC000000003`, name: 'Partners', organization: ORG, created_at: iso(T0 - 70 * DAY), updated_at: iso(T0 - 7 * DAY), member_count: 2 },
      ],
      eventTypes: Array.from({ length: 15 }, (_, k) => eventType(k)),
      events,
      invitees: new Map(events.map((ev) => [ev.uri, Array.from({ length: ev.invitees_counter.total }, (_, i) => invitee(ev, i))])),
      forms,
      submissions,
      // 300 activity log entries every 6 hours from January 2025.
      entries: Array.from({ length: 300 }, (_, k) => entry(k, T0 + 30 * 60 * 1000 + k * 6 * HOUR)),
    };
  };
  build();

  // A page of a list, with Calendly's pagination object. page_token is an
  // opaque token (here the offset in base64url).
  const page = (req, rows, max = 100) => {
    const count = Number(req.query.get('count') || 20);
    if (!(Number.isInteger(count) && count >= 1 && count <= max)) return fail(400, 'Invalid Argument', 'The supplied parameters are invalid.', [{ parameter: 'count', message: `must be between 1 and ${max}` }]);
    const token = req.query.get('page_token');
    let from = 0;
    if (token) {
      from = Number(Buffer.from(token, 'base64url').toString());
      if (!Number.isInteger(from) || from < 0) return fail(400, 'Invalid Argument', 'The supplied parameters are invalid.', [{ parameter: 'page_token', message: 'is invalid' }]);
    }
    const slice = rows.slice(from, from + count);
    const link = (at) => {
      const q = new URLSearchParams(req.query);
      q.set('page_token', Buffer.from(String(at)).toString('base64url'));
      return `${API}${req.path}?${q}`;
    };
    const next = from + count < rows.length ? from + count : null;
    const prev = from > 0 ? Math.max(0, from - count) : null;
    return {
      json: {
        collection: slice,
        pagination: {
          count: slice.length,
          next_page: next === null ? null : link(next),
          previous_page: prev === null ? null : link(prev),
          next_page_token: next === null ? null : Buffer.from(String(next)).toString('base64url'),
          previous_page_token: prev === null ? null : Buffer.from(String(prev)).toString('base64url'),
        },
      },
    };
  };

  const sortBy = (rows, sort, allowed, fallback) => {
    const [field, dir] = (sort || fallback).split(':');
    if (!allowed.includes(field) || !['asc', 'desc'].includes(dir)) return null;
    const out = [...rows].sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0));
    return dir === 'desc' ? out.reverse() : out;
  };
  const badSort = () => fail(400, 'Invalid Argument', 'The supplied parameters are invalid.', [{ parameter: 'sort', message: 'is invalid' }]);
  const badTime = (p) => fail(400, 'Invalid Argument', 'The supplied parameters are invalid.', [{ parameter: p, message: 'must be a valid ISO 8601 date-time' }]);
  const missing = (p) => fail(400, 'Invalid Argument', 'The supplied parameters are invalid.', [{ parameter: p, message: 'is required' }]);
  const timeParam = (req, p) => {
    const v = req.query.get(p);
    if (v === null) return { ok: true, value: null };
    const t = Date.parse(v);
    return Number.isFinite(t) && /^\d{4}-\d{2}-\d{2}T/.test(v) ? { ok: true, value: t } : { ok: false };
  };
  // organization (admin only) or user: which member's records.
  const owner = (req, required) => {
    const org = req.query.get('organization');
    const user = req.query.get('user');
    if (org && org !== ORG) return { error: fail(403, 'Permission Denied', 'You do not have permission to access this resource.') };
    if (user && !/^https:\/\/api\.calendly\.com\/users\/USRREC\d{9}$/.test(user)) return { error: fail(404, 'Resource Not Found', 'The server could not find the requested resource.') };
    if (required && !org && !user) return { error: fail(400, 'Invalid Argument', 'The supplied parameters are invalid.', [{ parameter: 'organization', message: 'One of organization or user must be provided' }]) };
    return { user: org ? null : user };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'Unauthenticated', 'The access token is invalid');
    calls += 1;
    if (calls === 5) {
      limited += 1;
      return { status: 429, headers: { 'x-ratelimit-limit': '500', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' }, json: { title: 'Too Many Requests', message: 'You have exceeded the rate limit. Please try again later.' } };
    }
    if (req.method !== 'GET') return fail(405, 'Method Not Allowed', 'The method is not allowed for this resource.');
    const p = req.path;
    if (p === '/users/me') return { json: { resource: me() } };
    if (p === '/organization_memberships') {
      const o = owner(req, false);
      if (o.error) return o.error;
      return page(req, data.memberships.filter((m) => !o.user || m.user.uri === o.user));
    }
    if (p === '/groups') {
      if (!req.query.get('organization')) return missing('organization');
      if (req.query.get('organization') !== ORG) return fail(403, 'Permission Denied', 'You do not have permission to access this resource.');
      return page(req, data.groups);
    }
    if (p === '/event_types') {
      const o = owner(req, true);
      if (o.error) return o.error;
      const rows = sortBy(data.eventTypes.filter((e) => !o.user || e.profile.owner === o.user), req.query.get('sort'), ['name', 'position', 'created_at', 'updated_at'], 'name:asc');
      return rows ? page(req, rows) : badSort();
    }
    if (p === '/scheduled_events') {
      const o = owner(req, true);
      if (o.error) return o.error;
      const min = timeParam(req, 'min_start_time');
      if (!min.ok) return badTime('min_start_time');
      const max = timeParam(req, 'max_start_time');
      if (!max.ok) return badTime('max_start_time');
      const status = req.query.get('status');
      const hostOf = o.user ? Number(o.user.slice(-9)) : null;
      let rows = data.events.filter((e) => (hostOf === null || e.host === hostOf) && (min.value === null || Date.parse(e.start_time) >= min.value) && (max.value === null || Date.parse(e.start_time) < max.value) && (!status || e.status === status));
      rows = sortBy(rows, req.query.get('sort'), ['start_time'], 'start_time:asc');
      if (!rows) return badSort();
      return page(req, rows.map(({ host, ...rest }) => rest)); // eslint-disable-line no-unused-vars
    }
    let m = /^\/scheduled_events\/([A-Za-z0-9]+)\/invitees$/.exec(p);
    if (m) {
      const list = data.invitees.get(`${API}/scheduled_events/${m[1]}`);
      if (!list) return fail(404, 'Resource Not Found', 'The server could not find the requested resource.');
      const status = req.query.get('status');
      const rows = sortBy(list.filter((i) => !status || i.status === status), req.query.get('sort'), ['created_at'], 'created_at:asc');
      return rows ? page(req, rows) : badSort();
    }
    if (p === '/routing_forms') {
      if (!req.query.get('organization')) return missing('organization');
      const rows = sortBy(data.forms, req.query.get('sort'), ['created_at'], 'created_at:asc');
      return rows ? page(req, rows) : badSort();
    }
    if (p === '/routing_form_submissions') {
      const form = req.query.get('form');
      if (!form) return missing('form');
      if (!data.forms.some((f) => f.uri === form)) return fail(404, 'Resource Not Found', 'The server could not find the requested resource.');
      const rows = sortBy(data.submissions.filter((s) => s.routing_form === form), req.query.get('sort'), ['created_at'], 'created_at:asc');
      return rows ? page(req, rows) : badSort();
    }
    if (p === '/activity_log_entries') {
      if (!req.query.get('organization')) return missing('organization');
      const min = timeParam(req, 'min_occurred_at');
      if (!min.ok) return badTime('min_occurred_at');
      let rows = data.entries.filter((e) => min.value === null || Date.parse(e.occurred_at) > min.value);
      rows = sortBy(rows, req.query.get('sort'), ['occurred_at'], 'occurred_at:desc');
      if (!rows) return badSort();
      const out = page(req, rows, 1000);
      if (out.json) Object.assign(out.json, { total_count: rows.length, exceeds_max_total_count: false, last_event_time: rows.length ? rows[rows.length - 1].occurred_at : null });
      return out;
    }
    return fail(404, 'Resource Not Found', 'The server could not find the requested resource.');
  };

  return {
    token: TOKEN,
    org: ORG,
    handler,
    reset: build,
    // How many 429 answers were sent.
    limited: () => limited,
    // One new member and one new event type; four new events (one a group
    // event with three invitees) and one event canceled; two new routing form
    // submissions; six new activity log entries.
    advance: () => {
      const now = Date.now();
      data.memberships.push(membership(12));
      data.eventTypes.push(eventType(15));
      for (let k = 0; k < 4; k += 1) {
        const ev = event(500 + k, now + (k + 1) * DAY, k === 3 ? { name: 'Team sync', invitees_counter: { total: 3, active: 3, limit: 10 } } : {});
        data.events.push(ev);
        data.invitees.set(ev.uri, Array.from({ length: ev.invitees_counter.total }, (_, i) => invitee(ev, i)));
      }
      const target = data.events.find((e) => e.uri.endsWith('EVREC0000000010'));
      Object.assign(target, { status: 'canceled', updated_at: iso(now - 60000), cancellation: { canceled_by: 'Member 10', reason: 'Out sick', canceler_type: 'host', created_at: iso(now - 60000) }, invitees_counter: { ...target.invitees_counter, active: 0 } });
      for (const inv of data.invitees.get(target.uri)) Object.assign(inv, { status: 'canceled', updated_at: iso(now - 60000), cancellation: target.cancellation });
      data.submissions.push(submission(data.forms[1], 35), submission(data.forms[1], 36));
      for (let k = 0; k < 6; k += 1) data.entries.push(entry(300 + k, now - (6 - k) * 60000));
    },
  };
};

module.exports = { createCalendlyApi };
