'use strict';
// Recorded Pipedrive API for the tests: deals, persons, organizations,
// activities, products, pipelines and stages from API v2 and users from API
// v1, in the shape of Pipedrive's API reference, served the way the v2
// endpoints answer: cursor and limit (at most 500) with
// additional_data.next_cursor, updated_since (inclusive, RFC 3339 without
// fractions of a second), sort_by and sort_direction, the status filter on
// deals (open deals only when none is sent), the x-api-token header, and one
// 429. Not captured from a real company.

const TOKEN = 'recordedpipedrivetoken000000000000000000';
const ORIGIN = 'https://rosetta.pipedrive.com';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const STATUSES = ['open', 'won', 'lost'];

const deal = (i, updated) => {
  const added = T0 + i * 15 * HOUR;
  const status = i % 40 === 0 ? 'deleted' : STATUSES[i % 3];
  return { id: i, title: `Deal ${i}`, creator_user_id: 11 + (i % 7), owner_id: 11 + (i % 7), value: (i * 113) % 20000, person_id: 1 + (i % 600), org_id: i % 4 ? 1 + (i % 200) : null, stage_id: 1 + (i % 9), pipeline_id: i % 9 < 5 ? 1 : 2, currency: 'EUR', add_time: iso(added), update_time: iso(updated || added + (i % 6) * HOUR), stage_change_time: iso(added + HOUR), is_deleted: status === 'deleted', status, probability: null, lost_reason: status === 'lost' ? 'Price' : null, visible_to: 3, close_time: status === 'won' || status === 'lost' ? iso(added + 2 * HOUR) : null, won_time: status === 'won' ? iso(added + 2 * HOUR) : null, lost_time: status === 'lost' ? iso(added + 2 * HOUR) : null, expected_close_date: iso(added + 30 * 24 * HOUR).slice(0, 10), label_ids: i % 5 ? [] : [4], origin: 'ManuallyCreated', origin_id: null, channel: null, channel_id: null, custom_fields: { '9dc80c50d78a15643bfc4ca79d76156a73a1ca0e': i % 2 ? 'Inbound' : 'Outbound' } };
};
const person = (i, updated) => {
  const added = T0 + i * 20 * HOUR;
  return { id: i, name: `Person ${i}`, first_name: 'Person', last_name: String(i), owner_id: 11 + (i % 7), org_id: i % 3 ? 1 + (i % 200) : null, add_time: iso(added), update_time: iso(updated || added + 2 * HOUR), emails: [{ value: `person${i}@example.com`, primary: true, label: 'work' }], phones: i % 4 ? [] : [{ value: `+389 70 ${String(100000 + i).slice(-6)}`, primary: true, label: 'mobile' }], is_deleted: false, visible_to: 3, label_ids: [], picture_id: null, custom_fields: {} };
};
const org = (i, updated) => {
  const added = T0 + i * 50 * HOUR;
  return { id: i, name: `Company ${i}`, owner_id: 11 + (i % 7), add_time: iso(added), update_time: iso(updated || added + 3 * HOUR), is_deleted: false, visible_to: 3, label_ids: [], address: { value: `Street ${i}, Skopje`, country: 'North Macedonia', locality: 'Skopje' }, custom_fields: {} };
};
const activity = (i, updated) => {
  const added = T0 + i * 11 * HOUR;
  return { id: i, subject: `Call ${i}`, type: ['call', 'meeting', 'email', 'task'][i % 4], owner_id: 11 + (i % 7), creator_user_id: 11, is_deleted: false, add_time: iso(added), update_time: iso(updated || added + HOUR), deal_id: 1 + (i % 900), lead_id: null, person_id: 1 + (i % 600), org_id: null, project_id: null, due_date: iso(added + 48 * HOUR).slice(0, 10), due_time: '10:00', duration: '00:30', busy: true, done: i % 3 === 0, marked_as_done_time: i % 3 === 0 ? iso(added + 50 * HOUR) : null, location: null, participants: [{ person_id: 1 + (i % 600), primary: true }], attendees: null, conference_meeting_client: null, conference_meeting_url: null, note: i % 5 ? null : 'Asked for a demo', public_description: null, priority: null };
};

const createPipedriveApi = () => {
  let data;
  let calls = 0;
  const build = () => {
    data = {
      deals: Array.from({ length: 900 }, (_, k) => deal(k + 1)),
      persons: Array.from({ length: 600 }, (_, k) => person(k + 1)),
      organizations: Array.from({ length: 200 }, (_, k) => org(k + 1)),
      activities: Array.from({ length: 1200 }, (_, k) => activity(k + 1)),
      products: Array.from({ length: 60 }, (_, k) => ({ id: k + 1, name: `Product ${k + 1}`, code: `P-${k + 1}`, description: null, unit: 'pcs', tax: 18, category: null, owner_id: 11, is_linkable: true, is_deleted: false, visible_to: 3, add_time: iso(T0 + k * HOUR), update_time: iso(T0 + k * HOUR), billing_frequency: 'one-time', billing_frequency_cycles: null, prices: [{ product_id: k + 1, price: 10 * (k + 1), currency: 'EUR', cost: 4 * (k + 1), direct_cost: null, notes: '' }], custom_fields: {} })),
      pipelines: [{ id: 1, name: 'Sales', order_nr: 1, is_deleted: false, is_deal_probability_enabled: false, add_time: iso(T0), update_time: iso(T0) }, { id: 2, name: 'Partners', order_nr: 2, is_deleted: false, is_deal_probability_enabled: true, add_time: iso(T0), update_time: iso(T0) }],
      stages: Array.from({ length: 9 }, (_, k) => ({ id: k + 1, order_nr: k < 5 ? k + 1 : k - 4, name: ['Lead', 'Contacted', 'Demo', 'Proposal', 'Negotiation', 'Intro', 'Pilot', 'Contract', 'Live'][k], is_deleted: false, deal_probability: 100, pipeline_id: k < 5 ? 1 : 2, is_deal_rot_enabled: k === 3, days_to_rotten: k === 3 ? 14 : null, add_time: iso(T0), update_time: iso(T0) })),
      users: Array.from({ length: 7 }, (_, k) => ({ id: 11 + k, name: `Seller ${k + 1}`, default_currency: 'EUR', locale: 'en_US', lang: 1, email: `seller${k + 1}@example.com`, phone: null, activated: true, last_login: '2026-12-01 09:00:00', created: '2024-05-01 09:00:00', modified: '2026-12-01 09:00:00', has_created_company: k === 0, access: [{ app: 'sales', admin: k === 0, permission_set_id: 'a1' }], active_flag: k !== 6, timezone_name: 'Europe/Skopje', timezone_offset: '+01:00', role_id: 1, icon_url: null, is_you: k === 0, is_deleted: false, is_admin: k === 0 ? 1 : 0 })),
    };
  };
  build();
  const enc = (n) => Buffer.from(`{"o":${n}}`).toString('base64');
  const dec = (s) => JSON.parse(Buffer.from(s, 'base64').toString()).o;

  const v2 = (req, rows0) => {
    const q = req.query;
    const limit = Number(q.get('limit') || 100);
    if (limit > 500) return { status: 400, json: { success: false, error: 'Validation failed: limit: Number must be less than or equal to 500', code: 'ERR_SCHEMA_VALIDATION_FAILED' } };
    const since = q.get('updated_since');
    if (since && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(since)) return { status: 400, json: { success: false, error: 'Validation failed: updated_since: Invalid datetime', code: 'ERR_SCHEMA_VALIDATION_FAILED' } };
    let rows = rows0.filter((r) => !since || Date.parse(r.update_time) >= Date.parse(since));
    const key = q.get('sort_by') || 'id';
    const dir = q.get('sort_direction') === 'desc' ? -1 : 1;
    rows = rows.slice().sort((a, b) => dir * ((key === 'id' ? a.id - b.id : Date.parse(a[key]) - Date.parse(b[key])) || a.id - b.id));
    const from = q.get('cursor') ? dec(q.get('cursor')) : 0;
    const page = rows.slice(from, from + limit);
    return { json: { success: true, data: page, additional_data: { next_cursor: from + limit < rows.length ? enc(from + limit) : null } } };
  };

  const handler = (req) => {
    if (req.headers['x-api-token'] !== TOKEN) return { status: 401, json: { success: false, error: 'unauthorized access', errorCode: 401, error_info: 'Please check developers.pipedrive.com' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { success: false, error: 'Request over limit', errorCode: 429 } };
    switch (req.path) {
      case '/api/v1/users/me':
        return { json: { success: true, data: { ...data.users[0], company_id: 555, company_name: 'Rosetta', company_domain: 'rosetta' } } };
      case '/api/v1/users':
        return { json: { success: true, data: data.users } };
      case '/api/v2/deals': {
        const statuses = (req.query.get('status') || 'open').split(',');
        return v2(req, data.deals.filter((d) => statuses.includes(d.status)));
      }
      case '/api/v2/persons':
      case '/api/v2/organizations':
      case '/api/v2/activities':
      case '/api/v2/products':
      case '/api/v2/pipelines':
      case '/api/v2/stages':
        return v2(req, data[req.path.slice(8)]);
      default:
        return { status: 404, json: { success: false, error: 'Unknown method .', errorCode: 404 } };
    }
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    reset: build,
    // 5 new and 3 changed deals, 2 changed persons, a new organization, 4 new activities.
    advance: () => {
      const now = Date.now() - 5 * 60000;
      for (let k = 1; k <= 5; k += 1) data.deals.push(deal(900 + k, now + k * 1000));
      for (const i of [3, 6, 9]) Object.assign(data.deals[i - 1], { status: 'won', won_time: iso(now), update_time: iso(now + 10000 + i * 1000) });
      for (const i of [1, 2]) Object.assign(data.persons[i - 1], { name: `Person ${i} (moved)`, update_time: iso(now + 20000 + i * 1000) });
      data.organizations.push(org(201, now + 30000));
      for (let k = 1; k <= 4; k += 1) data.activities.push(activity(1200 + k, now + 40000 + k * 1000));
    },
  };
};

module.exports = { createPipedriveApi, TOKEN };
