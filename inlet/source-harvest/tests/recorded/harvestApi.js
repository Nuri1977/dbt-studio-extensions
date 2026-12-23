'use strict';
// Recorded Harvest API v2 for the tests, written from Harvest's API reference
// (help.getharvest.com/api-v2), in the shape it documents. NOT captured from a
// real account: every record here is sample data made up for the tests.
//
// https://api.harvestapp.com/v2, every request with Authorization: Bearer
// <personal access token>, Harvest-Account-Id: <account id> and a User-Agent
// (400 without one). Lists answer
//   { <name>: [...], per_page, total_pages, total_entries, next_page,
//     previous_page, page, links: { first, next, previous, last } }
// with per_page 1 to 2000 (default 2000; more is 422 "Invalid per_page
// parameter"), cursor-based: links.next is a whole URL with a cursor, null on
// the last page; page, next_page and previous_page are null except on the
// first and last pages. updated_since (ISO 8601 date and time) keeps the
// records updated since then. Time entries come newest spent_date first, the
// other lists newest created first. Times are ISO 8601 in UTC, dates
// YYYY-MM-DD. Errors: 401 { error: 'invalid_token', error_description }, 403
// for an account the token may not read, 422 { message }, and one 429 with a
// Retry-After header (100 requests per 15 seconds).

const ORIGIN = 'https://api.harvestapp.com';
const TOKEN = 'recorded-harvest-token';
const ACCOUNT = '1234567';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const BEFORE = Date.parse('2024-03-01T00:00:00Z');

// Harvest writes times to the second, with a Z.
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

const createHarvestApi = () => {
  let data;
  let calls = 0;

  const client = (k, at, extra = {}) => ({
    id: 5735000 + k,
    name: `Client ${k}`,
    is_active: k % 9 !== 0,
    address: `${k} Main St.\r\nSkopje 1000`,
    statement_key: `statement${String(k).padStart(26, '0')}`,
    created_at: iso(at - DAY),
    updated_at: iso(at),
    currency: k % 4 === 0 ? 'EUR' : 'USD',
    ...extra,
  });

  const contact = (k, at, extra = {}) => ({
    id: 4706000 + k,
    title: k % 3 ? 'Owner' : null,
    first_name: 'Contact',
    last_name: String(k),
    email: `contact${k}@example.com`,
    phone_office: '',
    phone_mobile: k % 2 ? '555-0100' : '',
    fax: '',
    invoice_recipient_status: k % 5 === 0 ? 'cc' : 'to',
    created_at: iso(at - HOUR),
    updated_at: iso(at),
    client: { id: 5735000 + (k % 55), name: `Client ${k % 55}` },
    ...extra,
  });

  const project = (k, at, extra = {}) => ({
    id: 14307000 + k,
    name: `Project ${k}`,
    code: `P${k}`,
    is_active: k % 10 !== 9,
    bill_by: ['Project', 'Tasks', 'People', 'none'][k % 4],
    budget: k % 3 ? 100 + k : null,
    budget_by: k % 3 ? 'project' : 'none',
    budget_is_monthly: false,
    notify_when_over_budget: k % 2 === 0,
    over_budget_notification_percentage: 80.0,
    show_budget_to_all: false,
    created_at: iso(at - 2 * DAY),
    updated_at: iso(at),
    starts_on: day(at - 2 * DAY),
    ends_on: k % 4 === 0 ? day(at + 90 * DAY) : null,
    over_budget_notification_date: null,
    notes: k % 5 === 0 ? 'Retainer' : '',
    cost_budget: null,
    cost_budget_include_expenses: false,
    hourly_rate: k % 4 === 0 ? null : 100.0 + (k % 5) * 10,
    fee: k % 7 === 0 ? 25000.0 : null,
    fee_schedule: null,
    is_billable: k % 8 !== 7,
    is_fixed_fee: k % 7 === 0,
    currency: 'USD',
    milestones: [],
    tags: k % 6 === 0 ? [{ id: 1, name: 'internal' }] : [],
    client: { id: 5735000 + (k % 55), name: `Client ${k % 55}`, currency: 'USD' },
    ...extra,
  });

  const task = (k, at) => ({
    id: 8083000 + k,
    name: ['Graphic Design', 'Programming', 'Project Management', 'Research', 'Meetings'][k % 5] + (k >= 5 ? ` ${k}` : ''),
    billable_by_default: k % 5 !== 4,
    default_hourly_rate: k % 5 === 4 ? null : 100.0 + k,
    is_default: k < 4,
    is_active: k !== 24,
    created_at: iso(at - DAY),
    updated_at: iso(at),
  });

  const user = (k, at, extra = {}) => ({
    id: 1782000 + k,
    first_name: 'User',
    last_name: String(k),
    email: `user${k}@example.com`,
    telephone: '',
    timezone: 'Europe/Skopje',
    weekly_capacity: 126000,
    has_access_to_all_future_projects: k < 3,
    is_contractor: k % 6 === 5,
    is_active: k !== 17,
    calendar_integration_enabled: false,
    calendar_integration_source: null,
    created_at: iso(at - DAY),
    updated_at: iso(at),
    can_create_projects: k < 3,
    default_hourly_rate: 100.0 + k * 5,
    cost_rate: 50.0 + k,
    roles: k % 3 ? ['Developer'] : ['Designer'],
    departments: [],
    access_roles: k === 0 ? ['administrator'] : k < 4 ? ['manager', 'project_creator'] : ['member'],
    permissions_profile: k === 0 ? 'Administrator' : k < 4 ? 'Manager' : 'Member',
    avatar_url: 'https://d3s3969qhosaug.cloudfront.net/v2/user.png',
    employee_id: k % 2 ? `E${k}` : null,
    saml_exempt: false,
    ...extra,
  });

  const taskAssignment = (k, at, extra = {}) => ({
    id: 155500000 + k,
    billable: k % 5 !== 4,
    is_active: true,
    created_at: iso(at - HOUR),
    updated_at: iso(at),
    hourly_rate: k % 3 ? 100.0 : null,
    budget: null,
    project: { id: 14307000 + (k % 120), name: `Project ${k % 120}`, code: `P${k % 120}` },
    task: { id: 8083000 + (k % 25), name: `Task ${k % 25}` },
    ...extra,
  });

  const timeEntry = (k, at, extra = {}) => {
    const hours = Math.round(((k % 16) + 1) * 0.25 * 100) / 100;
    const billed = k % 11 === 0;
    return {
      id: 636700000 + k,
      spent_date: day(at),
      hours,
      hours_without_timer: hours,
      rounded_hours: Math.ceil(hours * 4) / 4,
      notes: k % 4 ? `Work item ${k}` : null,
      is_locked: billed,
      locked_reason: billed ? 'Item Invoiced and Locked for this Time Period' : null,
      approval_status: ['unsubmitted', 'submitted', 'approved'][k % 3],
      is_closed: k % 3 === 2,
      is_billed: billed,
      timer_started_at: null,
      started_time: k % 2 ? '9:00am' : null,
      ended_time: k % 2 ? '11:00am' : null,
      is_running: false,
      billable: k % 7 !== 6,
      budgeted: k % 3 !== 0,
      billable_rate: k % 7 === 6 ? null : 100.0 + (k % 5) * 10,
      cost_rate: 50.0,
      created_at: iso(at),
      updated_at: iso(at + 30 * 60 * 1000),
      user: { id: 1782000 + (k % 18), name: `User ${k % 18}` },
      client: { id: 5735000 + (k % 55), name: `Client ${k % 55}`, currency: 'USD' },
      project: { id: 14307000 + (k % 120), name: `Project ${k % 120}`, code: `P${k % 120}` },
      task: { id: 8083000 + (k % 25), name: `Task ${k % 25}` },
      user_assignment: { id: 125068000 + (k % 18), is_project_manager: k % 18 === 0, is_active: true, budget: null, created_at: iso(T0 - DAY), updated_at: iso(T0 - DAY), hourly_rate: 100.0 },
      task_assignment: { id: 155500000 + (k % 400), billable: true, is_active: true, created_at: iso(T0 - DAY), updated_at: iso(T0 - DAY), hourly_rate: 100.0, budget: null },
      invoice: billed ? { id: 13150000 + (k % 240), number: String(1000 + (k % 240)) } : null,
      external_reference: k % 25 === 0 ? { id: `ext${k}`, group_id: 'g1', account_id: 'a1', permalink: `https://tracker.example.com/issues/${k}`, service: 'tracker.example.com', service_icon_url: null } : null,
      ...extra,
    };
  };

  const expense = (k, at, extra = {}) => ({
    id: 15296000 + k,
    notes: k % 3 ? `Expense ${k}` : null,
    total_cost: Math.round((12.5 + (k % 20) * 7.25) * 100) / 100,
    units: 1.0,
    is_closed: false,
    approval_status: ['unsubmitted', 'submitted', 'approved'][k % 3],
    is_locked: false,
    is_billed: k % 10 === 0,
    locked_reason: null,
    spent_date: day(at),
    created_at: iso(at),
    updated_at: iso(at + HOUR),
    billable: k % 4 !== 3,
    receipt: k % 5 === 0 ? { url: `https://receipts.example.com/${k}.png`, file_name: `receipt${k}.png`, file_size: 39410, content_type: 'image/png' } : null,
    user: { id: 1782000 + (k % 18), name: `User ${k % 18}` },
    user_assignment: { id: 125068000 + (k % 18), is_project_manager: false, is_active: true, budget: null, created_at: iso(T0 - DAY), updated_at: iso(T0 - DAY), hourly_rate: 100.0 },
    project: { id: 14307000 + (k % 120), name: `Project ${k % 120}`, code: `P${k % 120}` },
    expense_category: { id: 4195900 + (k % 4), name: ['Transportation', 'Lodging', 'Meals', 'Mileage'][k % 4], unit_price: k % 4 === 3 ? 0.5 : null, unit_name: k % 4 === 3 ? 'mile' : null },
    client: { id: 5735000 + (k % 55), name: `Client ${k % 55}`, currency: 'USD' },
    invoice: k % 10 === 0 ? { id: 13150000 + (k % 240), number: String(1000 + (k % 240)) } : null,
    ...extra,
  });

  const lineItems = (k) => [
    { id: 53341000 + k, kind: 'Service', description: `Work ${k}`, quantity: 2.0, unit_price: 100.0 + (k % 5) * 10, amount: 2 * (100.0 + (k % 5) * 10), taxed: true, taxed2: false, project: { id: 14307000 + (k % 120), name: `Project ${k % 120}`, code: `P${k % 120}` } },
  ];

  const invoice = (k, at, extra = {}) => {
    const amount = 2 * (100.0 + (k % 5) * 10);
    const state = ['draft', 'open', 'paid', 'closed'][k % 4];
    return {
      id: 13150000 + k,
      client_key: `invoicekey${String(k).padStart(30, '0')}`,
      number: String(1000 + k),
      purchase_order: k % 6 === 0 ? `PO-${k}` : '',
      amount,
      due_amount: state === 'paid' || state === 'closed' ? 0.0 : amount,
      tax: 5.0,
      tax_amount: Math.round(amount * 0.05 * 100) / 100,
      tax2: null,
      tax2_amount: 0.0,
      discount: null,
      discount_amount: 0.0,
      subject: `Invoice ${k}`,
      notes: '',
      currency: 'USD',
      state,
      period_start: day(at - 30 * DAY),
      period_end: day(at),
      issue_date: day(at),
      due_date: day(at + 30 * DAY),
      payment_term: 'net 30',
      payment_options: ['credit_card'],
      sent_at: state === 'draft' ? null : iso(at + HOUR),
      paid_at: state === 'paid' ? iso(at + 10 * DAY) : null,
      paid_date: state === 'paid' ? day(at + 10 * DAY) : null,
      closed_at: state === 'closed' ? iso(at + 20 * DAY) : null,
      recurring_invoice_id: k % 12 === 0 ? 9000 + k : null,
      created_at: iso(at),
      updated_at: iso(at + 2 * HOUR),
      client: { id: 5735000 + (k % 55), name: `Client ${k % 55}` },
      estimate: k % 8 === 0 ? { id: 1439800 + (k % 70) } : null,
      retainer: null,
      creator: { id: 1782000, name: 'User 0' },
      line_items: lineItems(k),
      ...extra,
    };
  };

  const estimate = (k, at, extra = {}) => {
    const amount = 2 * (100.0 + (k % 5) * 10);
    const state = ['draft', 'sent', 'accepted', 'declined'][k % 4];
    return {
      id: 1439800 + k,
      client_key: `estimatekey${String(k).padStart(29, '0')}`,
      number: String(k + 1),
      purchase_order: '',
      amount,
      tax: 5.0,
      tax_amount: Math.round(amount * 0.05 * 100) / 100,
      tax2: null,
      tax2_amount: 0.0,
      discount: k % 5 === 0 ? 10.0 : null,
      discount_amount: k % 5 === 0 ? amount * 0.1 : 0.0,
      subject: `Estimate ${k}`,
      notes: '',
      currency: 'USD',
      state,
      issue_date: day(at),
      sent_at: state === 'draft' ? null : iso(at + HOUR),
      accepted_at: state === 'accepted' ? iso(at + 3 * DAY) : null,
      declined_at: state === 'declined' ? iso(at + 3 * DAY) : null,
      created_at: iso(at),
      updated_at: iso(at + 4 * DAY),
      client: { id: 5735000 + (k % 55), name: `Client ${k % 55}` },
      creator: { id: 1782000, name: 'User 0' },
      line_items: lineItems(k),
      ...extra,
    };
  };

  const build = () => {
    // 60 clients: 5 last changed in 2024 (before the start date), 55 from 2025.
    const clients = [...Array.from({ length: 5 }, (_, k) => client(100 + k, BEFORE + k * DAY)), ...Array.from({ length: 55 }, (_, k) => client(k, T0 + k * DAY + 3 * HOUR))];
    const contacts = Array.from({ length: 90 }, (_, k) => contact(k, T0 + k * 15 * HOUR + 60000));
    const projects = Array.from({ length: 120 }, (_, k) => project(k, T0 + k * 10 * HOUR + 120000));
    const tasks = Array.from({ length: 25 }, (_, k) => task(k, T0 + k * DAY + 180000));
    const users = Array.from({ length: 18 }, (_, k) => user(k, T0 + k * 3 * DAY + 240000));
    const taskAssignments = Array.from({ length: 400 }, (_, k) => taskAssignment(k, T0 + k * 5 * HOUR + 300000));
    // 4,500 time entries, one every 2 hours: three pages of 2000.
    const timeEntries = Array.from({ length: 4500 }, (_, k) => timeEntry(k, T0 + k * 2 * HOUR + 360000));
    const expenses = Array.from({ length: 300 }, (_, k) => expense(k, T0 + k * 26 * HOUR + 420000));
    const invoices = Array.from({ length: 240 }, (_, k) => invoice(k, T0 + k * 30 * HOUR + 480000));
    const estimates = Array.from({ length: 70 }, (_, k) => estimate(k, T0 + k * 4 * DAY + 540000));
    data = { clients, contacts, projects, tasks, users, task_assignments: taskAssignments, time_entries: timeEntries, expenses, invoices, estimates };
  };
  build();

  const error = (status, json, headers) => ({ status, json, headers });

  const list = (name, req) => {
    const perPage = req.query.has('per_page') ? Number(req.query.get('per_page')) : 2000;
    if (!(Number.isInteger(perPage) && perPage >= 1 && perPage <= 2000)) return error(422, { message: 'Invalid per_page parameter' });
    const since = req.query.get('updated_since');
    if (since !== null && !Number.isFinite(Date.parse(since))) return error(422, { message: 'Invalid updated_since parameter' });
    let rows = data[name].filter((r) => since === null || Date.parse(r.updated_at) >= Date.parse(since));
    // Newest first: by spent_date for time entries, by creation for the rest.
    const order = name === 'time_entries' ? (r) => `${r.spent_date}|${r.created_at}|${String(r.id).padStart(12, '0')}` : (r) => `${r.created_at}|${String(r.id).padStart(12, '0')}`;
    rows = rows.slice().sort((a, b) => (order(a) < order(b) ? 1 : order(a) > order(b) ? -1 : 0));
    let from = 0;
    const cursor = req.query.get('cursor');
    if (cursor) {
      const decoded = /^offset:(\d+)$/.exec(Buffer.from(cursor, 'base64').toString('utf8'));
      if (!decoded) return error(422, { message: 'Invalid cursor parameter' });
      from = Number(decoded[1]);
    }
    const page = rows.slice(from, from + perPage);
    const totalPages = Math.max(1, Math.ceil(rows.length / perPage));
    const number = Math.floor(from / perPage) + 1;
    const first = number === 1;
    const last = from + perPage >= rows.length;
    const url = (extra) => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(extra)) q.set(k, v);
      q.set('per_page', String(perPage));
      if (since !== null) q.set('updated_since', since);
      return `${ORIGIN}/v2/${name}?${q}`;
    };
    const cursorOf = (offset) => Buffer.from(`offset:${offset}`).toString('base64');
    return {
      json: {
        [name]: page,
        per_page: perPage,
        total_pages: totalPages,
        total_entries: rows.length,
        next_page: first || last ? (last ? null : number + 1) : null,
        previous_page: first || last ? (first ? null : number - 1) : null,
        page: first || last ? number : null,
        links: {
          first: url({ page: '1' }),
          next: last ? null : url({ cursor: cursorOf(from + perPage) }),
          previous: first ? null : url({ cursor: cursorOf(Math.max(0, from - perPage)) }),
          last: url({ page: String(totalPages) }),
        },
      },
    };
  };

  const handler = (req) => {
    if (!req.headers['user-agent']) return error(400, { message: 'A User-Agent header is required.' });
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return error(401, { error: 'invalid_token', error_description: 'The access token provided is expired, revoked, malformed or invalid for other reasons.' });
    if (req.headers['harvest-account-id'] !== ACCOUNT) return error(403, { error: 'forbidden', error_description: 'The token does not have access to this account.' });
    calls += 1;
    if (calls === 4) return error(429, { message: 'Too Many Requests' }, { 'retry-after': '1' });
    if (req.method !== 'GET') return error(405, { message: 'Method not allowed' });
    if (req.path === '/v2/users/me') return { json: data.users[0] };
    const m = /^\/v2\/([a-z_]+)$/.exec(req.path);
    if (!m || !data[m[1]]) return error(404, { message: 'Not Found' });
    return list(m[1], req);
  };

  return {
    origin: ORIGIN,
    token: TOKEN,
    account: ACCOUNT,
    handler,
    reset: build,
    // Three new clients and one changed; one new contact; one project
    // archived; one user given a new rate; two new task assignments; 25 new
    // time entries and two changed (one billed); two new expenses; one new
    // invoice and one paid; one estimate accepted.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 3; k += 1) data.clients.push(client(200 + k, now - 10 * 60000 + k * 60000));
      Object.assign(data.clients.find((c) => c.id === 5735010), { name: 'Client 10 Renamed', updated_at: iso(now - 5 * 60000) });
      data.contacts.push(contact(90, now - 20 * 60000));
      Object.assign(data.projects.find((p) => p.id === 14307007), { is_active: false, updated_at: iso(now - 15 * 60000) });
      Object.assign(data.users.find((u) => u.id === 1782005), { default_hourly_rate: 175.0, updated_at: iso(now - 25 * 60000) });
      data.task_assignments.push(taskAssignment(400, now - 30 * 60000), taskAssignment(401, now - 29 * 60000));
      for (let k = 0; k < 25; k += 1) data.time_entries.push(timeEntry(4500 + k, now - 3 * HOUR + k * 60000));
      Object.assign(data.time_entries.find((t) => t.id === 636700012), { hours: 7.5, rounded_hours: 7.5, notes: 'Corrected', updated_at: iso(now - 40 * 60000) });
      Object.assign(data.time_entries.find((t) => t.id === 636700013), { is_billed: true, is_locked: true, invoice: { id: 13150240, number: '1240' }, updated_at: iso(now - 35 * 60000) });
      data.expenses.push(expense(300, now - 50 * 60000), expense(301, now - 45 * 60000));
      data.invoices.push(invoice(240, now - 3 * HOUR));
      Object.assign(data.invoices.find((i) => i.id === 13150001), { state: 'paid', due_amount: 0.0, paid_at: iso(now - HOUR), paid_date: day(now - HOUR), updated_at: iso(now - HOUR) });
      Object.assign(data.estimates.find((e) => e.id === 1439800), { state: 'accepted', accepted_at: iso(now - 2 * HOUR), updated_at: iso(now - 2 * HOUR) });
    },
  };
};

module.exports = { createHarvestApi };
