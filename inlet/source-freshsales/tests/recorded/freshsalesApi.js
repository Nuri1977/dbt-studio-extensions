'use strict';
// Recorded Freshsales (Freshworks CRM) REST API for the tests, written by
// hand in the shape of Freshsales' own API reference; NOT captured from a
// real account.
//
// https://<bundle alias>.myfreshworks.com/crm/sales/api/..., signed in with
// the header "Authorization: Token token=<API key>". Contacts, accounts and
// deals are listed through saved views (GET /api/<entity>/view/<view id>),
// whose IDs come from GET /api/<entity>/filters; lists take page (from 1)
// and per_page (25 when missing, at most 100), and the views sort and
// sort_type (asc or desc) on the documented fields. Lists answer
// { <entity>: [...], meta: { total, total_pages } } (the contacts view and
// sales activities give only total; a page past the end is empty). Tasks
// and appointments take filter=open or filter=completed; the selector
// endpoints (owners, deal pipelines, deal stages) answer one list. Times
// are written with the account's offset (+05:30). Errors as
// { errors: { code, message } }; a refused key as { login: 'failed',
// message }; one 429 on the way.

const ORIGIN = 'https://rosetta-test.myfreshworks.com';
const CLASSIC_ORIGIN = 'https://rosetta-test.freshsales.io';
const API_KEY = 'recorded-freshsales-api-key';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const OFFSET = 5.5 * HOUR;

// Freshsales writes times in the account's time zone: 2025-01-01T05:30:00+05:30.
const ts = (t) => `${new Date(t + OFFSET).toISOString().slice(0, 19)}+05:30`;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const fail = (status, message) => ({ status, json: { errors: { code: status, message } } });

const VIEWS = {
  contacts: [[1, 'My Contacts', true], [3, 'New Contacts', true], [4, 'All Contacts', true], [9, 'Hot leads', false]],
  sales_accounts: [[21, 'My Accounts', true], [22, 'All Accounts', true], [23, 'Recently Imported', true]],
  deals: [[31, 'My Deals', true], [32, 'All Deals', true], [33, 'Won Deals', true]],
};
const MODEL = { contacts: 'Contact', sales_accounts: 'SalesAccount', deals: 'Deal' };
// The fields each view may sort on.
const SORTS = {
  contacts: ['lead_score', 'created_at', 'updated_at', 'open_deals_amount', 'last_contacted'],
  sales_accounts: ['open_deals_amount', 'created_at', 'updated_at', 'last_contacted'],
  deals: ['amount', 'created_at', 'updated_at', 'expected_close'],
};

const contact = (k, updated) => ({
  id: 7000 + k,
  first_name: `First${k}`,
  last_name: `Last${k}`,
  display_name: `First${k} Last${k}`,
  avatar: null,
  job_title: k % 3 ? 'Buyer' : 'CTO',
  city: 'Skopje',
  state: null,
  zipcode: '1000',
  country: 'North Macedonia',
  email: `contact${k}@example.com`,
  emails: [{ id: 90000 + k, value: `contact${k}@example.com`, is_primary: true, label: 'Work', _destroy: false }],
  time_zone: 'Europe/Skopje',
  work_number: k % 4 ? null : `+389 2 ${String(300000 + k)}`,
  mobile_number: `+389 70 ${String(100000 + k)}`,
  address: `Street ${k}`,
  last_seen: null,
  lead_score: (k * 7) % 100,
  last_contacted: k % 5 ? ts(updated - DAY) : null,
  open_deals_amount: String((k % 9) * 1000.5),
  won_deals_amount: '0.0',
  links: { conversations: `/crm/sales/contacts/${7000 + k}/conversations/all` },
  last_contacted_sales_activity_mode: k % 5 ? 'Call' : null,
  custom_field: { cf_segment: k % 2 ? 'SMB' : 'Enterprise' },
  created_at: ts(updated - 10 * DAY),
  updated_at: ts(updated),
  keyword: null,
  medium: k % 3 ? 'Web' : null,
  last_contacted_mode: k % 5 ? 'Call' : null,
  recent_note: null,
  won_deals_count: 0,
  last_contacted_via_sales_activity: null,
  completed_sales_sequences: null,
  active_sales_sequences: null,
  web_form_ids: null,
  open_deals_count: k % 9 ? 1 : 0,
  last_assigned_at: ts(updated - 9 * DAY),
  facebook: null,
  twitter: k % 6 ? null : `contact${k}`,
  linkedin: null,
  is_deleted: false,
  team_user_ids: null,
  external_id: null,
  work_email: null,
  subscription_status: 1,
  subscription_types: '2;3;4;5;1',
  customer_fit: 0,
  record_type_id: '71000000001',
  whatsapp_subscription_status: 2,
  sms_subscription_status: 2,
  last_seen_chat: null,
  first_seen_chat: null,
  locale: null,
  total_sessions: null,
  phone_numbers: [],
  owner_id: 11 + (k % 6),
  territory_id: k % 2 ? 2 : null,
  lead_source_id: k % 4 ? 31 : null,
  campaign_id: null,
  contact_status_id: 41 + (k % 3),
  lifecycle_stage_id: 51 + (k % 4),
  sales_account_id: k % 3 ? 4000 + (k % 120) : null,
});

const account = (k, updated) => ({
  id: 4000 + k,
  name: `Company ${k}`,
  address: `Boulevard ${k}`,
  city: 'Skopje',
  state: null,
  zipcode: '1000',
  country: 'North Macedonia',
  number_of_employees: 10 * (k + 1),
  annual_revenue: k % 4 ? String(50000 * (k + 1)) : null,
  website: `https://company${k}.example.com`,
  owner_id: 11 + (k % 6),
  phone: `+389 2 ${String(200000 + k)}`,
  open_deals_amount: String((k % 5) * 2500),
  open_deals_count: k % 5 ? 1 : 0,
  won_deals_amount: '0.0',
  won_deals_count: 0,
  last_contacted: null,
  last_contacted_mode: null,
  facebook: null,
  twitter: null,
  linkedin: k % 7 ? null : `https://www.linkedin.com/company/company${k}`,
  links: { conversations: `/crm/sales/sales_accounts/${4000 + k}/conversations/all` },
  territory_id: null,
  created_at: ts(updated - 20 * DAY),
  updated_at: ts(updated),
  avatar: null,
  parent_sales_account_id: k > 100 ? 4000 + (k - 100) : null,
  recent_note: null,
  last_contacted_via_sales_activity: null,
  last_contacted_sales_activity_mode: null,
  custom_field: { cf_tier: ['Gold', 'Silver', 'Bronze'][k % 3] },
  last_assigned_at: null,
  tags: [],
  is_deleted: false,
  team_user_ids: null,
  industry_type_id: 61 + (k % 5),
  business_type_id: 71 + (k % 2),
});

const deal = (k, updated, extra = {}) => ({
  id: 8000 + k,
  name: `Deal ${k}`,
  amount: String(1000 * ((k % 20) + 1)),
  base_currency_amount: String(1000 * ((k % 20) + 1)),
  expected_close: day(updated + 30 * DAY),
  closed_date: null,
  stage_updated_time: ts(updated - DAY),
  custom_field: { cf_source: k % 2 ? 'Inbound' : 'Partner' },
  probability: 20 + (k % 5) * 10,
  updated_at: ts(updated),
  created_at: ts(updated - 15 * DAY),
  deal_pipeline_id: k % 3 ? 101 : 102,
  deal_stage_id: k % 3 ? 201 + (k % 5) : 211 + (k % 4),
  age: 15,
  links: { conversations: `/crm/sales/deals/${8000 + k}/conversations/all` },
  recent_note: null,
  completed_sales_sequences: null,
  active_sales_sequences: null,
  web_form_id: null,
  upcoming_activities_time: null,
  collaboration: {},
  last_assigned_at: ts(updated - 15 * DAY),
  tags: [],
  last_contacted_sales_activity_mode: null,
  last_contacted_via_sales_activity: null,
  expected_deal_value: String(200 * ((k % 20) + 1)),
  is_deleted: false,
  team_user_ids: null,
  avatar: null,
  fc_widget_collaboration: {},
  forecast_category: 1,
  deal_prediction: null,
  deal_prediction_last_updated_at: null,
  record_type_id: '71000000002',
  owner_id: 11 + (k % 6),
  sales_account_id: 4000 + (k % 120),
  currency_id: 1,
  deal_reason_id: null,
  deal_type_id: 81 + (k % 2),
  deal_payment_status_id: null,
  lead_source_id: k % 4 ? 31 : null,
  campaign_id: null,
  territory_id: null,
  ...extra,
});

const activity = (k, at) => ({
  id: 9100 + k,
  title: `Call with contact ${k}`,
  notes: k % 3 ? `Talked about plan ${k}` : null,
  start_date: ts(at),
  end_date: ts(at + 30 * 60 * 1000),
  owner_id: 11 + (k % 6),
  creater_id: 11 + (k % 6),
  updater_id: 11 + (k % 6),
  sales_activity_type_id: 301 + (k % 3),
  sales_activity_outcome_id: k % 4 ? 401 : null,
  targetable_id: 7000 + (k % 260),
  targetable_type: 'Contact',
  latitude: k % 5 ? null : 41.9981,
  longitude: k % 5 ? null : 21.4254,
  location: k % 5 ? null : 'Skopje',
  checkedin_at: null,
  completed_date: ts(at + 30 * 60 * 1000),
  conversation_time: '00:30',
  custom_field: {},
  created_at: ts(at),
  updated_at: ts(at + HOUR),
});

const task = (k, at, done) => ({
  id: 9500 + k,
  status: done ? 1 : 0,
  title: `Follow up ${k}`,
  description: k % 2 ? `Send the offer to contact ${k}` : null,
  due_date: ts(at + 2 * DAY),
  created_at: ts(at),
  updated_at: ts(at + (done ? DAY : 0)),
  owner_id: 11,
  creater_id: 11,
  updater_id: 11,
  targetable_id: 8000 + (k % 180),
  targetable_type: 'Deal',
  completed_date: done ? ts(at + DAY) : null,
  task_type_id: 501 + (k % 2),
  outcome_id: done ? 601 : null,
});

const appointment = (k, from, done) => ({
  id: 9800 + k,
  time_zone: 'Europe/Skopje',
  title: `Demo ${k}`,
  description: null,
  location: k % 2 ? 'Zoom' : 'Office',
  from_date: ts(from),
  end_date: ts(from + HOUR),
  is_allday: false,
  latitude: null,
  longitude: null,
  outcome_id: done ? 701 : null,
  creater_id: 11,
  updater_id: 11,
  targetable_id: 7000 + k,
  targetable_type: 'Contact',
  created_at: ts(from - 5 * DAY),
  updated_at: ts(from - 5 * DAY),
  provider: k % 2 ? 'zoom' : null,
  conference_id: k % 2 ? `zoom-${k}` : null,
});

const createFreshsalesApi = () => {
  let data;
  let calls = 0;

  const build = () => {
    // Contacts: the first 20 last changed in 2024 (before the start date),
    // then one every 2 days from January 2025.
    const contacts = Array.from({ length: 260 }, (_, k) => contact(k, k < 20 ? T0 - (40 - k) * DAY : T0 + (k - 20) * 2 * DAY + 5 * 60 * 1000));
    const accounts = Array.from({ length: 120 }, (_, k) => account(k, k < 10 ? T0 - (30 - k) * DAY : T0 + (k - 10) * 4 * DAY + 7 * 60 * 1000));
    const deals = Array.from({ length: 180 }, (_, k) => deal(k, k < 15 ? T0 - (20 - k) * DAY : T0 + (k - 15) * 3 * DAY + 11 * 60 * 1000));
    const activities = Array.from({ length: 140 }, (_, k) => activity(k, T0 + k * 3 * DAY));
    const tasks = [...Array.from({ length: 60 }, (_, k) => task(k, T0 + k * 5 * DAY, false)), ...Array.from({ length: 45 }, (_, k) => task(60 + k, T0 + k * 6 * DAY, true))];
    const appointments = [...Array.from({ length: 12 }, (_, k) => appointment(k, Date.now() + (k + 1) * DAY, false)), ...Array.from({ length: 30 }, (_, k) => appointment(12 + k, T0 + k * 7 * DAY, true))];
    const users = Array.from({ length: 6 }, (_, k) => ({ id: 11 + k, display_name: `Seller ${k + 1}`, email: `seller${k + 1}@example.com`, is_active: k !== 5, work_number: null, mobile_number: k ? null : '+389 70 000000' }));
    const pipelines = [{ id: 101, name: 'Default Pipeline', is_default: true, position: 1, created_at: ts(T0 - 300 * DAY), updated_at: ts(T0 - 300 * DAY) }, { id: 102, name: 'Partners', is_default: false, position: 2, created_at: ts(T0 - 100 * DAY), updated_at: ts(T0 - 100 * DAY) }];
    const stage = (id, name, position, pipeline, forecast, probability) => ({ id, name, position, forecast_type: forecast, updated_at: ts(T0 - 100 * DAY), deal_pipeline_id: pipeline, choice_type: forecast === 'Open' ? 1 : forecast === 'Won' ? 2 : 3, probability });
    const stages = {
      101: [stage(201, 'New', 1, 101, 'Open', 10), stage(202, 'Demo', 2, 101, 'Open', 40), stage(203, 'Negotiation', 3, 101, 'Open', 70), stage(204, 'Won', 4, 101, 'Won', 100), stage(205, 'Lost', 5, 101, 'Lost', 0)],
      102: [stage(211, 'Intro', 1, 102, 'Open', 20), stage(212, 'Pilot', 2, 102, 'Open', 60), stage(213, 'Signed', 3, 102, 'Won', 100), stage(214, 'Dropped', 4, 102, 'Lost', 0)],
    };
    data = { contacts, sales_accounts: accounts, deals, activities, tasks, appointments, users, pipelines, stages };
  };
  build();

  // One page of a list: page from 1, per_page 25 by default and at most 100.
  const pageOf = (req, key, rows, { totalPages = true } = {}) => {
    const per = Math.min(100, Math.max(1, Number(req.query.get('per_page') || 25)));
    const page = Math.max(1, Number(req.query.get('page') || 1));
    const meta = { total: rows.length };
    if (totalPages) meta.total_pages = Math.max(1, Math.ceil(rows.length / per));
    return { json: { [key]: rows.slice((page - 1) * per, page * per), meta } };
  };

  const sortRows = (req, entity, rows) => {
    const sort = req.query.get('sort');
    if (!sort) return { rows };
    if (!SORTS[entity].includes(sort)) return { error: fail(400, `Invalid sort field ${sort}`) };
    const dir = req.query.get('sort_type') === 'desc' ? -1 : 1;
    const value = (r) => (sort.endsWith('_at') || sort === 'last_contacted' ? Date.parse(r[sort] || 0) : Number(r[sort] || 0));
    return { rows: rows.slice().sort((a, b) => dir * (value(a) - value(b) || a.id - b.id)) };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Token token=${API_KEY}`) return { status: 401, json: { login: 'failed', message: 'Incorrect or expired API key' } };
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: { code: 429, message: 'You have exceeded the limit of requests per hour' } } };
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    if (!req.path.startsWith('/crm/sales/api/')) return fail(404, 'The requested page does not exist');
    const parts = req.path.replace('/crm/sales/api/', '').split('/');
    const [entity] = parts;
    if (parts.length === 2 && parts[1] === 'filters' && VIEWS[entity]) {
      return { json: { filters: VIEWS[entity].map(([id, name, isDefault], i) => ({ id, name, model_class_name: MODEL[entity], user_id: 11, is_default: isDefault, is_public: true, updated_at: ts(T0 - (50 - i) * DAY) })) } };
    }
    if (parts.length === 3 && parts[1] === 'view' && VIEWS[entity]) {
      const view = VIEWS[entity].find(([id]) => String(id) === parts[2]);
      if (!view) return fail(404, 'View not found');
      // Only the All views are filled in here; the others hold the first few.
      const all = /^All /.test(view[1]) ? data[entity] : data[entity].slice(0, 3);
      const s = sortRows(req, entity, all);
      if (s.error) return s.error;
      return pageOf(req, entity, s.rows, { totalPages: entity !== 'contacts' });
    }
    if (req.path === '/crm/sales/api/sales_activities') return pageOf(req, 'sales_activities', data.activities, { totalPages: false });
    if (req.path === '/crm/sales/api/tasks' || req.path === '/crm/sales/api/appointments') {
      const filter = req.query.get('filter');
      if (!['open', 'completed'].includes(filter)) return fail(400, `Invalid filter ${filter}`);
      const key = parts[0];
      const done = filter === 'completed';
      const rows = key === 'tasks' ? data.tasks.filter((t) => (t.status === 1) === done) : data.appointments.filter((a) => (a.outcome_id !== null) === done);
      return pageOf(req, key, rows);
    }
    if (req.path === '/crm/sales/api/selector/owners') return { json: { users: data.users } };
    if (req.path === '/crm/sales/api/selector/deal_pipelines') return { json: { deal_pipelines: data.pipelines } };
    const st = /^\/crm\/sales\/api\/selector\/deal_pipelines\/(\d+)\/deal_stages$/.exec(req.path);
    if (st) return data.stages[st[1]] ? { json: { deal_stages: data.stages[st[1]] } } : fail(404, 'Deal pipeline not found');
    return fail(404, 'The requested page does not exist');
  };

  return {
    apiKey: API_KEY,
    handler,
    reset: build,
    // Two new contacts and one changed; one account changed; a new deal and
    // one won; a new open task; a new sales activity; an upcoming
    // appointment held (it moves from open to completed).
    advance: () => {
      const now = Date.now();
      data.contacts.push(contact(260, now - 2 * HOUR), contact(261, now - HOUR));
      Object.assign(data.contacts.find((c) => c.id === 7100), { job_title: 'Head of Sales', updated_at: ts(now - 30 * 60 * 1000) });
      Object.assign(data.sales_accounts.find((a) => a.id === 4050), { number_of_employees: 999, updated_at: ts(now - 40 * 60 * 1000) });
      data.deals.push(deal(180, now - 3 * HOUR));
      Object.assign(data.deals.find((d) => d.id === 8020), { deal_stage_id: 204, probability: 100, closed_date: day(now), updated_at: ts(now - 20 * 60 * 1000) });
      data.tasks.push(task(105, now - HOUR, false));
      data.activities.push(activity(140, now - 2 * HOUR));
      Object.assign(data.appointments[0], { outcome_id: 701, from_date: ts(now - 2 * HOUR), end_date: ts(now - HOUR) });
    },
  };
};

module.exports = { createFreshsalesApi, ORIGIN, CLASSIC_ORIGIN };
