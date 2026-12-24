'use strict';
// Recorded Copper Developer API (v1) for the tests, written by hand from
// Copper's own API reference (developer.copper.com), in the shape it
// documents; NOT captured from a real account.
//
// https://api.copper.com/developer_api/v1. Every request carries the
// X-PW-AccessToken (the API key), X-PW-Application: developer_api and
// X-PW-UserEmail (the key owner's address) headers. Lists of people,
// companies, leads, opportunities, projects, tasks, activities and users
// are POST .../search with a JSON body: page_size (1 to 200, default 20)
// and page_number (from 1); the answer is a bare JSON array, and a page
// shorter than page_size is the last. Leads, opportunities, projects and
// tasks take minimum_modified_date (Unix seconds); people and companies
// take no modified-date filter but sort by date_modified; activities take
// minimum_activity_date. Leads leave out converted leads unless
// include_converted_leads is true. Times are Unix seconds. Pipelines,
// custom field definitions, customer sources and loss reasons are GET and
// come whole. Errors as { success: false, status, message }, and one 429 on
// the way (with retry-after).

const ORIGIN = 'https://api.copper.com';
const API_KEY = 'sample-key-for-tests';
const EMAIL = 'owner@example.com';
const HOUR = 3600;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z') / 1000;

const fail = (status, message) => ({ status, json: { success: false, status, message } });
const cf = (k) => [
  { custom_field_definition_id: 101, value: k % 2 ? `Segment ${k % 4}` : null },
  { custom_field_definition_id: 102, value: k % 3 === 0 ? [1, 2] : [] },
];
const PIPELINES = [
  { id: 501, name: 'Sales', type: 'opportunity', is_revenue: true, stages: [{ id: 6001, name: 'Qualified', win_probability: 10 }, { id: 6002, name: 'Demo', win_probability: 30 }, { id: 6003, name: 'Proposal', win_probability: 60 }, { id: 6004, name: 'Negotiation', win_probability: 80 }] },
  { id: 502, name: 'Onboarding', type: 'project', is_revenue: false, stages: [{ id: 6101, name: 'Kickoff', win_probability: 0 }, { id: 6102, name: 'Setup', win_probability: 0 }, { id: 6103, name: 'Live', win_probability: 0 }] },
];
const SORTS = {
  people: ['name', 'title', 'email', 'phone', 'date_modified', 'date_created', 'city', 'state', 'country', 'zip', 'socials'],
  companies: ['name', 'phone', 'contact', 'date_modified', 'date_created', 'email_domain', 'city', 'state', 'country', 'zip', 'assignee', 'last_interaction', 'interaction_count'],
  leads: ['name', 'company_name', 'title', 'value', 'email', 'phone', 'date_modified', 'date_created', 'city', 'state', 'country', 'zip', 'inactive_days', 'socials'],
  opportunities: ['assignee', 'company_name', 'customer_source_id', 'date_created', 'date_modified', 'inactive_days', 'interaction_count', 'last_interaction', 'monetary_unit', 'monetary_value', 'name', 'primary_contact', 'priority', 'stage', 'status'],
  projects: ['name', 'assigned_to', 'related_to', 'status', 'date_modified', 'date_created'],
  tasks: ['name', 'assigned_to', 'related_to', 'status', 'priority', 'due_date', 'reminder_date', 'completed_date', 'date_created', 'date_modified'],
};
const DEFAULT_SORT = { people: 'name', companies: 'date_modified', leads: 'name', opportunities: 'name', projects: 'name', tasks: 'due_date' };

// A time for record k of n: the first `old` ones in 2024, the rest one every
// `step` seconds from 2025-01-01.
const at = (k, old, step, plus) => (k < old ? T0 - (old * 2 - k) * DAY : T0 + (k - old) * step + plus);

const createCopperApi = () => {
  let data;
  let calls = 0;

  const makePerson = (k, modified) => ({
    id: 10000 + k,
    name: `Person ${k}`,
    prefix: null,
    first_name: 'Person',
    middle_name: null,
    last_name: String(k),
    suffix: null,
    address: { street: `${k} Main St`, city: 'Skopje', state: '', postal_code: '1000', country: 'MK' },
    assignee_id: k % 5 ? 900 + (k % 4) : null,
    company_id: 20000 + (k % 150),
    company_name: `Company ${k % 150}`,
    contact_type_id: 301 + (k % 3),
    details: k % 4 ? null : 'Met at a conference',
    emails: [{ email: `person${k}@example.com`, category: 'work' }],
    phone_numbers: k % 2 ? [{ number: `+38970${String(k).padStart(6, '0')}`, category: 'mobile' }] : [],
    socials: [],
    tags: k % 3 ? ['customer'] : [],
    title: k % 2 ? 'CTO' : 'CEO',
    websites: [],
    custom_fields: cf(k),
    date_created: modified - 20 * DAY,
    date_modified: modified,
    date_last_contacted: k % 3 ? modified - DAY : null,
    interaction_count: k % 7,
    leads_converted_from: [],
    date_lead_created: null,
  });

  const makeCompany = (k, modified) => ({
    id: 20000 + k,
    name: `Company ${k}`,
    address: { street: `${k} Market St`, city: 'Skopje', state: '', postal_code: '1000', country: 'MK' },
    assignee_id: 900 + (k % 4),
    contact_type_id: 301,
    details: null,
    email_domain: `company${k}.example.com`,
    phone_numbers: [{ number: '+38923000000', category: 'work' }],
    primary_contact_id: 10000 + k,
    socials: [],
    tags: k % 2 ? ['partner'] : [],
    websites: [{ url: `https://company${k}.example.com`, category: 'work' }],
    custom_fields: cf(k),
    interaction_count: k % 9,
    date_created: modified - 40 * DAY,
    date_modified: modified,
  });

  const makeLead = (k, modified) => {
    const converted = k % 40 === 0;
    return {
      id: 30000 + k,
      name: `Lead ${k}`,
      prefix: null,
      first_name: 'Lead',
      last_name: String(k),
      middle_name: null,
      suffix: null,
      address: null,
      assignee_id: 900 + (k % 4),
      company_name: `Prospect ${k}`,
      customer_source_id: 401 + (k % 4),
      details: null,
      email: { email: `lead${k}@prospect.example.com`, category: 'work' },
      interaction_count: k % 5,
      monetary_unit: 'USD',
      monetary_value: 100 * k,
      socials: [],
      status: converted ? 'Converted' : ['New', 'Unqualified', 'Contacted', 'Qualified'][k % 4],
      status_id: converted ? 205 : 201 + (k % 4),
      tags: [],
      title: 'Buyer',
      websites: [],
      phone_numbers: [],
      custom_fields: cf(k),
      date_created: modified - 3 * DAY,
      date_modified: modified,
      date_last_contacted: null,
      converted_opportunity_id: converted ? 40000 + k : null,
      converted_contact_id: converted ? 10000 + k : null,
      converted_at: converted ? modified : null,
    };
  };

  const makeOpp = (k, modified, status = ['Open', 'Open', 'Lost', 'Won'][k % 4]) => {
    const stage = PIPELINES[0].stages[k % 4];
    return {
      id: 40000 + k,
      name: `Deal ${k}`,
      assignee_id: 900 + (k % 4),
      close_date: '1/15/2026',
      company_id: 20000 + (k % 150),
      company_name: `Company ${k % 150}`,
      customer_source_id: 401 + (k % 4),
      details: k % 5 ? null : 'Renewal',
      loss_reason_id: status === 'Lost' ? 701 + (k % 3) : null,
      pipeline_id: 501,
      pipeline_is_revenue: true,
      pipeline_stage_id: stage.id,
      pipeline_type: 'opportunity',
      primary_contact_id: 10000 + (k % 400),
      priority: ['None', 'Low', 'Medium', 'High'][k % 4],
      status,
      tags: [],
      interaction_count: k % 6,
      monetary_unit: 'USD',
      monetary_value: 1000 + 10 * k,
      converted_unit: 'EUR',
      converted_value: Math.round((1000 + 10 * k) * 0.9),
      win_probability: status === 'Won' ? 100 : status === 'Lost' ? 0 : stage.win_probability,
      date_stage_changed: modified - DAY,
      date_last_contacted: null,
      leads_converted_from: k % 40 === 0 ? [{ lead_id: 30000 + k, converted_timestamp: modified }] : [],
      date_lead_created: null,
      date_created: modified - 10 * DAY,
      date_modified: modified,
      custom_fields: cf(k),
    };
  };

  const makeProject = (k, modified) => ({
    id: 50000 + k,
    name: `Project ${k}`,
    related_resource: k % 2 ? { id: 40000 + k, type: 'opportunity' } : null,
    assignee_id: 900 + (k % 4),
    status: k % 3 ? 'Open' : 'Completed',
    details: null,
    tags: [],
    custom_fields: cf(k),
    date_created: modified - 7 * DAY,
    date_modified: modified,
  });

  const makeTask = (k, modified, done = k % 3 === 0) => ({
    id: 60000 + k,
    name: `Follow up ${k}`,
    related_resource: { id: 10000 + (k % 400), type: 'person' },
    assignee_id: 900 + (k % 4),
    due_date: modified + 2 * DAY,
    reminder_date: null,
    completed_date: done ? modified : null,
    priority: k % 4 ? 'None' : 'High',
    status: done ? 'Completed' : 'Open',
    details: null,
    tags: [],
    custom_fields: [],
    custom_activity_type_id: 801,
    date_created: modified - DAY,
    date_modified: modified,
  });

  const makeActivity = (k, when) => ({
    id: 70000 + k,
    parent: { id: 10000 + (k % 400), type: k % 5 ? 'person' : 'opportunity' },
    type: k % 4 ? { id: 1 + (k % 3), category: 'user' } : { id: 3, category: 'system' },
    user_id: 900 + (k % 4),
    details: k % 4 ? `Call notes ${k}` : null,
    activity_date: when,
    old_value: null,
    new_value: null,
    date_created: when + 600,
    date_modified: when + 600,
  });

  const build = () => {
    data = {
      people: Array.from({ length: 450 }, (_, k) => makePerson(k, at(k, 30, 10 * HOUR, 120))),
      companies: Array.from({ length: 180 }, (_, k) => makeCompany(k, at(k, 20, 30 * HOUR, 60))),
      leads: Array.from({ length: 260 }, (_, k) => makeLead(k, at(k, 25, 13 * HOUR, 300))),
      opportunities: Array.from({ length: 320 }, (_, k) => makeOpp(k, at(k, 20, 11 * HOUR, 200))),
      projects: Array.from({ length: 40 }, (_, k) => makeProject(k, at(k, 4, 5 * DAY, 100))),
      tasks: Array.from({ length: 230 }, (_, k) => makeTask(k, at(k, 10, 17 * HOUR, 50))),
      activities: Array.from({ length: 500 }, (_, k) => makeActivity(k, at(k, 40, 7 * HOUR, 30))),
      users: Array.from({ length: 12 }, (_, k) => ({ id: 900 + k, name: `User ${k}`, email: k ? `user${k}@example.com` : EMAIL })),
      customFieldDefinitions: [
        { id: 101, name: 'Segment', data_type: 'Dropdown', available_on: ['person', 'company', 'lead', 'opportunity'], is_filterable: true, options: [{ id: 1, name: 'SMB', rank: 0 }, { id: 2, name: 'Enterprise', rank: 1 }] },
        { id: 102, name: 'Products', data_type: 'MultiSelect', available_on: ['person', 'company', 'lead', 'opportunity', 'project'], is_filterable: true, options: [{ id: 1, name: 'Core', rank: 0 }, { id: 2, name: 'Add-on', rank: 1 }] },
        { id: 103, name: 'Contract value', data_type: 'Currency', available_on: ['opportunity'], is_filterable: true, currency: 'USD' },
        { id: 104, name: 'Renewal date', data_type: 'Date', available_on: ['opportunity', 'company'], is_filterable: true },
        { id: 105, name: 'Notes', data_type: 'Text', available_on: ['person'], is_filterable: false },
        { id: 106, name: 'VIP', data_type: 'Checkbox', available_on: ['person', 'company'], is_filterable: true },
      ],
      customerSources: [{ id: 401, name: 'Website' }, { id: 402, name: 'Referral' }, { id: 403, name: 'Event' }, { id: 404, name: 'Outbound' }],
      lossReasons: [{ id: 701, name: 'Price' }, { id: 702, name: 'Timing' }, { id: 703, name: 'Competitor' }],
    };
  };
  build();

  const paged = (body, rows) => {
    const size = body.page_size === undefined ? 20 : body.page_size;
    const number = body.page_number === undefined ? 1 : body.page_number;
    if (!Number.isInteger(size) || size < 1 || size > 200) return fail(422, 'Invalid input: page_size must be between 1 and 200');
    if (!Number.isInteger(number) || number < 1) return fail(422, 'Invalid input: page_number must be 1 or more');
    if ((number - 1) * size >= 100000) return { json: [] };
    return { json: rows.slice((number - 1) * size, number * size), headers: { 'X-PW-TOTAL': String(rows.length) } };
  };

  const sorted = (entity, body, rows) => {
    const by = body.sort_by || DEFAULT_SORT[entity];
    if (!SORTS[entity].includes(by)) return { error: fail(422, `Invalid input: sort_by must be one of ${SORTS[entity].join(', ')}`) };
    const dir = body.sort_direction || 'asc';
    if (!['asc', 'desc'].includes(dir)) return { error: fail(422, 'Invalid input: sort_direction must be asc or desc') };
    const key = by === 'date_modified' || by === 'date_created' ? by : 'name';
    const out = rows.slice().sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : a.id - b.id));
    if (dir === 'desc') out.reverse();
    return { rows: out };
  };

  const minimum = (body, rows, param, field) => {
    if (body[param] === undefined || body[param] === null) return { rows };
    if (typeof body[param] !== 'number') return { error: fail(422, `Invalid input: ${param} must be a Unix timestamp`) };
    return { rows: rows.filter((r) => r[field] >= body[param]) };
  };

  const search = (entity, body) => {
    let rows = data[entity];
    if (entity === 'people' || entity === 'companies') {
      if (body.minimum_modified_date !== undefined) return fail(422, 'Invalid input: unknown field minimum_modified_date');
    } else {
      const f = minimum(body, rows, 'minimum_modified_date', 'date_modified');
      if (f.error) return f.error;
      rows = f.rows;
    }
    if (entity === 'leads' && body.include_converted_leads !== true) rows = rows.filter((l) => l.status !== 'Converted');
    const s = sorted(entity, body, rows);
    if (s.error) return s.error;
    return paged(body, s.rows);
  };

  const handler = (req) => {
    const h = req.headers;
    if (h['x-pw-accesstoken'] !== API_KEY || h['x-pw-useremail'] !== EMAIL) return fail(401, 'Unauthorized');
    if (h['x-pw-application'] !== 'developer_api') return fail(400, 'Invalid input: X-PW-Application must be developer_api');
    calls += 1;
    if (calls === 8) return { status: 429, headers: { 'retry-after': '1' }, json: { success: false, status: 429, message: 'Rate limit exceeded' } };
    const p = req.path.replace(/^\/developer_api\/v1/, '');
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const searches = { '/people/search': 'people', '/companies/search': 'companies', '/leads/search': 'leads', '/opportunities/search': 'opportunities', '/projects/search': 'projects', '/tasks/search': 'tasks' };
    if (searches[p]) {
      if (req.method !== 'POST') return fail(404, 'Resource not found');
      if (!String(h['content-type'] || '').includes('application/json')) return fail(415, 'Content-Type must be application/json');
      return search(searches[p], body);
    }
    if (p === '/activities/search') {
      if (req.method !== 'POST') return fail(404, 'Resource not found');
      const f = minimum(body, data.activities, 'minimum_activity_date', 'activity_date');
      if (f.error) return f.error;
      return paged(body, f.rows.slice().sort((a, b) => b.activity_date - a.activity_date || b.id - a.id));
    }
    if (p === '/users/search') return req.method === 'POST' ? paged(body, data.users) : fail(404, 'Resource not found');
    if (req.method !== 'GET') return fail(404, 'Resource not found');
    if (p === '/users/me') return { json: data.users[0] };
    if (p === '/account') return { json: { id: 1234, name: 'Rosetta Test', primary_timezone: 'Europe/Skopje', settings: { setting_team_permissions_enabled: false, setting_enable_leads: true } } };
    if (p === '/pipelines') return { json: PIPELINES };
    if (p === '/custom_field_definitions') return { json: data.customFieldDefinitions };
    if (p === '/customer_sources') return { json: data.customerSources };
    if (p === '/loss_reasons') return { json: data.lossReasons };
    return fail(404, 'Resource not found');
  };

  return {
    apiKey: API_KEY,
    email: EMAIL,
    handler,
    // A new person and one changed; a new company and one renamed; a new
    // lead and one qualified; a new opportunity and one won; a new project;
    // a task completed and a new one; three new activities; a new user.
    advance: () => {
      const now = Math.floor(Date.now() / 1000);
      data.people.push(makePerson(450, now - 2 * HOUR));
      Object.assign(data.people.find((x) => x.id === 10200), { title: 'VP Sales', date_modified: now - HOUR });
      data.companies.push(makeCompany(180, now - 3 * HOUR));
      Object.assign(data.companies.find((x) => x.id === 20050), { name: 'Company 50 Ltd', date_modified: now - HOUR });
      data.leads.push(makeLead(260, now - 2 * HOUR));
      Object.assign(data.leads.find((x) => x.id === 30101), { status: 'Qualified', status_id: 204, date_modified: now - HOUR });
      data.opportunities.push(makeOpp(320, now - 3 * HOUR, 'Open'));
      Object.assign(data.opportunities.find((x) => x.id === 40150), { status: 'Won', win_probability: 100, date_modified: now - HOUR });
      data.projects.push(makeProject(40, now - 2 * HOUR));
      Object.assign(data.tasks.find((x) => x.id === 60061), { status: 'Completed', completed_date: now - HOUR, date_modified: now - HOUR });
      data.tasks.push(makeTask(230, now - 2 * HOUR, false));
      for (let k = 0; k < 3; k += 1) data.activities.push(makeActivity(500 + k, now - (3 - k) * HOUR));
      data.users.push({ id: 912, name: 'User 12', email: 'user12@example.com' });
    },
  };
};

module.exports = { createCopperApi, ORIGIN, T0 };
