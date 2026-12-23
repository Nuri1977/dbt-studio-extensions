'use strict';
// Recorded Close REST API (v1) for the tests, written by hand in the shape
// of Close's own API reference; NOT captured from a real account.
//
// https://api.close.com/api/v1, signed in with HTTP Basic: the API key as
// the username and an empty password. Lists answer { data, has_more } (some
// with total_results) and page with _skip and _limit (default 100). Leads
// come most recently updated first and take no date filter; contacts come
// newest first; opportunities and tasks take date_updated__gte / __lt and
// _order_by (tasks list only lead tasks unless _type says otherwise);
// activities take date_created__gte / __lt and come newest first. Custom
// field values are top-level keys "custom.cf_<id>". Pipelines and statuses
// come whole (has_more false). Errors as { error, field-errors }, and one
// 429 on the way (with retry-after).

const ORIGIN = 'https://api.close.com';
const API_KEY = 'api_recorded.close.key';
const ORG = 'orga_recorded';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

// Close writes times with microseconds and +00:00.
const ts = (t) => (t === null || t === undefined ? null : new Date(t).toISOString().replace('Z', '000+00:00'));
const fail = (status, error, fieldErrors) => ({ status, json: { error, ...(fieldErrors ? { 'field-errors': fieldErrors } : {}) } });
const user = (k) => `user_${String(k).padStart(4, '0')}`;
const lead = (k) => `lead_${String(k).padStart(5, '0')}`;
const STATUSES = [['stat_potential', 'Potential'], ['stat_bad', 'Bad Fit'], ['stat_qualified', 'Qualified'], ['stat_customer', 'Customer'], ['stat_lost', 'Not Interested']];
const PIPELINES = [
  { id: 'pipe_sales', name: 'Sales', statuses: [['stat_o_active', 'Active', 'active'], ['stat_o_demo', 'Demo', 'active'], ['stat_o_won', 'Won', 'won'], ['stat_o_lost', 'Lost', 'lost']] },
  { id: 'pipe_renew', name: 'Renewals', statuses: [['stat_r_open', 'Open', 'active'], ['stat_r_won', 'Renewed', 'won'], ['stat_r_lost', 'Churned', 'lost']] },
];

const createCloseApi = () => {
  let data;
  let calls = 0;

  const makeLead = (k, created, updated) => ({
    id: lead(k),
    name: `Company ${k}`,
    display_name: `Company ${k}`,
    status_id: STATUSES[k % 5][0],
    status_label: STATUSES[k % 5][1],
    description: k % 3 ? `Makes thing ${k}` : '',
    url: k % 2 ? `https://company${k}.example.com` : null,
    html_url: `https://app.close.com/lead/${lead(k)}/`,
    organization_id: ORG,
    created_by: user(k % 9),
    created_by_name: `User ${k % 9}`,
    updated_by: user((k + 1) % 9),
    updated_by_name: `User ${(k + 1) % 9}`,
    date_created: ts(created),
    date_updated: ts(updated),
    addresses: k % 4 ? [] : [{ label: 'business', address_1: `${k} Main St`, city: 'Skopje', country: 'MK' }],
    contacts: Array.from({ length: 1 + (k % 2) }, (_, n) => ({ id: `cont_${k}_${n}` })),
    opportunities: [],
    tasks: [],
    integration_links: [],
    ...(k % 3 === 0 ? { 'custom.cf_industry': ['Software', 'Retail', 'Health'][k % 9 / 3], 'custom.cf_seats': 5 + k } : {}),
  });

  const makeContact = (k, n, created, updated) => ({
    id: `cont_${k}_${n}`,
    lead_id: lead(k),
    name: `Person ${k}.${n}`,
    title: n ? 'CTO' : 'CEO',
    display_name: `Person ${k}.${n}`,
    emails: [{ email: `p${k}.${n}@company${k}.example.com`, type: 'office', is_unsubscribed: false }],
    phones: k % 3 ? [{ phone: `+3897000${String(k).padStart(4, '0')}`, type: 'mobile', country: 'MK', phone_formatted: '+389 70 000' }] : [],
    urls: [],
    timezone: 'Europe/Skopje',
    timezone_source: 'manual',
    organization_id: ORG,
    created_by: user(k % 9),
    updated_by: user(k % 9),
    date_created: ts(created),
    date_updated: ts(updated),
    integration_links: [],
    ...(n === 0 && k % 5 === 0 ? { 'custom.cf_birthday': '1990-01-01' } : {}),
  });

  const makeOpp = (k, created, updated, statusIndex) => {
    const pipe = PIPELINES[k % 7 === 0 ? 1 : 0];
    const st = pipe.statuses[statusIndex % pipe.statuses.length];
    const value = 1000 * (k + 1);
    const period = ['one_time', 'monthly', 'annual'][k % 3];
    const confidence = st[2] === 'won' ? 100 : st[2] === 'lost' ? 0 : 10 * (k % 10);
    return {
      id: `oppo_${String(k).padStart(5, '0')}`,
      organization_id: ORG,
      lead_id: lead(k % 200),
      lead_name: `Company ${k % 200}`,
      contact_id: `cont_${k % 200}_0`,
      contact_name: `Person ${k % 200}.0`,
      user_id: user(k % 9),
      user_name: `User ${k % 9}`,
      created_by: user(k % 9),
      updated_by: user(k % 9),
      value,
      value_period: period,
      value_currency: 'USD',
      value_formatted: `$${value / 100}${period === 'one_time' ? '' : ` ${period}`}`,
      annualized_value: period === 'monthly' ? value * 12 : value,
      confidence,
      expected_value: Math.floor((value * confidence) / 100),
      annualized_expected_value: Math.floor(((period === 'monthly' ? value * 12 : value) * confidence) / 100),
      status_id: st[0],
      status_label: st[1],
      status_display_name: `${pipe.name}: ${st[1]}`,
      status_type: st[2],
      pipeline_id: pipe.id,
      pipeline_name: pipe.name,
      date_won: st[2] === 'won' ? ts(updated).slice(0, 10) : null,
      date_lost: st[2] === 'lost' ? ts(updated) : null,
      date_created: ts(created),
      date_updated: ts(updated),
      note: k % 4 ? `Deal ${k}` : '',
      note_html: k % 4 ? `<p>Deal ${k}</p>` : '',
      attachments: [],
      integration_links: [],
      ...(k % 2 ? { 'custom.cf_source': 'Website' } : {}),
    };
  };

  const makeActivity = (k, at) => {
    const type = ['Note', 'Call', 'Email', 'LeadStatusChange', 'Meeting', 'Created'][k % 6];
    const base = {
      id: `acti_${String(k).padStart(5, '0')}`,
      _type: type,
      lead_id: lead(k % 200),
      contact_id: type === 'LeadStatusChange' || type === 'Created' ? null : `cont_${k % 200}_0`,
      user_id: user(k % 9),
      user_name: `User ${k % 9}`,
      created_by: user(k % 9),
      created_by_name: `User ${k % 9}`,
      updated_by: null,
      updated_by_name: null,
      date_created: ts(at),
      date_updated: ts(at + 60 * 1000),
      activity_at: ts(at - 5 * 60 * 1000),
      organization_id: ORG,
      source: type === 'Created' ? 'api' : 'Close.io',
    };
    if (type === 'Note') return { ...base, note: `Spoke about plan ${k}`, note_html: `<p>Spoke about plan ${k}</p>` };
    if (type === 'Call') return { ...base, direction: k % 2 ? 'outbound' : 'inbound', status: 'completed', duration: 60 + k, phone: '+38970000000', disposition: 'answered', recording_url: null };
    if (type === 'Email') return { ...base, direction: 'outgoing', status: 'sent', subject: `Follow-up ${k}`, to: [`p${k % 200}.0@company.example.com`], sender: 'me@example.com', body_text: 'Hello' };
    if (type === 'LeadStatusChange') return { ...base, old_status_id: 'stat_potential', old_status_label: 'Potential', new_status_id: 'stat_qualified', new_status_label: 'Qualified' };
    if (type === 'Meeting') return { ...base, title: `Demo ${k}`, status: 'completed', duration: 1800, starts_at: base.activity_at, ends_at: ts(at + 25 * 60 * 1000) };
    return base;
  };

  const makeTask = (k, created, updated, type) => ({
    _type: type,
    id: `task_${String(k).padStart(5, '0')}`,
    lead_id: lead(k % 200),
    lead_name: `Company ${k % 200}`,
    contact_id: type === 'lead' ? null : `cont_${k % 200}_0`,
    contact_name: type === 'lead' ? null : `Person ${k % 200}.0`,
    assigned_to: user(k % 9),
    assigned_to_name: `User ${k % 9}`,
    created_by: user(k % 9),
    created_by_name: `User ${k % 9}`,
    updated_by: user(k % 9),
    updated_by_name: `User ${k % 9}`,
    text: `Follow up ${k}`,
    date: ts(created + 2 * DAY),
    date_created: ts(created),
    date_updated: ts(updated),
    is_complete: k % 3 === 0,
    is_dateless: false,
    organization_id: ORG,
    object_id: null,
    object_type: null,
    view: k % 3 === 0 ? 'archive' : 'inbox',
  });

  const build = () => {
    // Leads: 230, one every 12 hours from 2025; the 20 oldest last changed
    // in 2024.
    const leads = Array.from({ length: 230 }, (_, k) => {
      const updated = k < 20 ? T0 - (40 - k) * DAY : T0 + (k - 20) * 12 * HOUR + 3 * 60 * 1000;
      return makeLead(k, updated - 30 * DAY, updated);
    });
    const contacts = leads.flatMap((l, k) => Array.from({ length: 1 + (k % 2) }, (_, n) => makeContact(k, n, Date.parse(l.date_created) + n * HOUR, Date.parse(l.date_updated))));
    // Opportunities: 150, one a day; the 10 oldest last changed in 2024.
    const opportunities = Array.from({ length: 150 }, (_, k) => {
      const updated = k < 10 ? T0 - (30 - k) * DAY : T0 + (k - 10) * DAY + 7 * HOUR;
      return makeOpp(k, updated - 5 * DAY, updated, k);
    });
    // Activities: 420, one every 9 hours; the 30 oldest made in 2024.
    const activities = Array.from({ length: 420 }, (_, k) => makeActivity(k, k < 30 ? T0 - (60 - k) * DAY : T0 + (k - 30) * 9 * HOUR + 11 * 60 * 1000));
    // Tasks: 130 of several kinds, one every 2 days; the 10 oldest changed
    // in 2024.
    const tasks = Array.from({ length: 130 }, (_, k) => {
      const updated = k < 10 ? T0 - (20 - k) * DAY : T0 + (k - 10) * 2 * DAY + 5 * HOUR;
      return makeTask(k, updated - DAY, updated, ['lead', 'lead', 'outgoing_call', 'incoming_email', 'missed_call'][k % 5]);
    });
    const users = Array.from({ length: 9 }, (_, k) => ({ id: user(k), first_name: `First${k}`, last_name: `Last${k}`, email: `user${k}@example.com`, image: `https://example.com/u${k}.png`, organizations: [ORG], date_created: ts(T0 - (400 - k) * DAY), date_updated: ts(T0 + k * DAY) }));
    const pipelines = PIPELINES.map((p, i) => ({ id: p.id, name: p.name, organization_id: ORG, created_by: user(0), updated_by: null, date_created: ts(T0 - (300 - i) * DAY), date_updated: ts(T0 - (300 - i) * DAY), statuses: p.statuses.map(([id, label, type]) => ({ id, label, type })) }));
    const leadStatuses = STATUSES.map(([id, label], i) => ({ id, label, color: ['blue', 'gray', 'green', 'teal', null][i], organization_id: ORG }));
    const opportunityStatuses = PIPELINES.flatMap((p) => p.statuses.map(([id, label, type]) => ({ id, label, type, pipeline_id: p.id, organization_id: ORG })));
    data = { leads, contacts, opportunities, activities, tasks, users, pipelines, leadStatuses, opportunityStatuses };
  };
  build();

  const page = (req, rows, { max = 200, total = false } = {}) => {
    const limit = req.query.has('_limit') ? Number(req.query.get('_limit')) : 100;
    const skip = req.query.has('_skip') ? Number(req.query.get('_skip')) : 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > max) return fail(400, `_limit must be between 1 and ${max}`);
    if (!Number.isInteger(skip) || skip < 0) return fail(400, 'Invalid _skip');
    if (skip > 35000) return fail(400, 'The maximum _skip is 35000; use an export for more.');
    const out = { has_more: skip + limit < rows.length, data: rows.slice(skip, skip + limit) };
    if (total) out.total_results = rows.length;
    return { json: out };
  };

  // __gte, __gt, __lte, __lt on a time field.
  const byDates = (req, rows, field) => {
    let out = rows;
    for (const [op, test] of [['gte', (a, b) => a >= b], ['gt', (a, b) => a > b], ['lte', (a, b) => a <= b], ['lt', (a, b) => a < b]]) {
      const raw = req.query.get(`${field}__${op}`);
      if (raw === null) continue; // eslint-disable-line no-continue
      const t = Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(raw) ? raw : `${raw}Z`);
      if (Number.isNaN(t)) return { error: fail(400, 'Invalid request', { [`${field}__${op}`]: 'Not a valid date or datetime.' }) };
      out = out.filter((r) => test(Date.parse(r[field]), t));
    }
    return { rows: out };
  };

  const ordered = (req, rows, allowed, fallback) => {
    const by = req.query.get('_order_by') || fallback;
    const field = by.replace(/^-/, '');
    if (!allowed.includes(field)) return { error: fail(400, 'Invalid request', { _order_by: `Must be one of ${allowed.join(', ')}.` }) };
    const out = rows.slice().sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : a.id < b.id ? -1 : 1));
    if (by.startsWith('-')) out.reverse();
    return { rows: out };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${API_KEY}:`).toString('base64')}`) return fail(401, 'The API key or OAuth token is not valid.');
    calls += 1;
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1', RateLimit: 'limit=40, remaining=0, reset=0.6' }, json: { error: 'API call count exceeded for this period', rate_reset: 0.6 } };
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    const p = req.path.replace(/^\/api\/v1/, '');
    if (p === '/me/') return { json: { ...data.users[0], last_used_timezone: 'Europe/Skopje', memberships: [{ id: 'memb_1', organization_id: ORG, role_id: 'admin', user_id: user(0) }], organizations: [{ id: ORG, name: 'Rosetta Test' }] } };
    if (p === '/lead/') {
      for (const key of req.query.keys()) if (/^date_updated/.test(key)) return fail(400, 'Invalid request', { [key]: 'Unknown field.' });
      const rows = data.leads.slice().sort((a, b) => (a.date_updated < b.date_updated ? 1 : -1));
      return page(req, rows, { total: true });
    }
    if (p === '/contact/') return page(req, data.contacts.slice().sort((a, b) => (a.date_created < b.date_created ? 1 : a.date_created > b.date_created ? -1 : a.id < b.id ? 1 : -1)));
    if (p === '/opportunity/') {
      const f = byDates(req, data.opportunities, 'date_updated');
      if (f.error) return f.error;
      const o = ordered(req, f.rows, ['date_won', 'date_updated', 'date_created', 'confidence', 'user_name', 'value', 'annualized_value', 'annualized_expected_value'], '-date_created');
      if (o.error) return o.error;
      return page(req, o.rows, { max: 250, total: true });
    }
    if (p === '/activity/') {
      if (req.query.has('_order_by') && req.query.get('_order_by') !== '-activity_at') return fail(400, 'Invalid request', { _order_by: 'Must be -activity_at.' });
      const f = byDates(req, data.activities, 'date_created');
      if (f.error) return f.error;
      return page(req, f.rows.slice().sort((a, b) => (a.date_created < b.date_created ? 1 : -1)));
    }
    if (p === '/task/') {
      const type = req.query.get('_type');
      let rows = type === 'all' ? data.tasks : data.tasks.filter((t) => t._type === (type || 'lead'));
      const f = byDates(req, rows, 'date_updated');
      if (f.error) return f.error;
      rows = f.rows;
      const o = ordered(req, rows, ['date', 'due_date', 'date_created', 'date_updated'], '-date_created');
      if (o.error) return o.error;
      return page(req, o.rows, { total: true });
    }
    if (p === '/user/') return page(req, data.users);
    if (p === '/pipeline/') return { json: { has_more: false, data: data.pipelines } };
    if (p === '/status/lead/') return { json: { has_more: false, data: data.leadStatuses } };
    if (p === '/status/opportunity/') return { json: { has_more: false, data: data.opportunityStatuses } };
    return fail(404, 'Not found');
  };

  return {
    apiKey: API_KEY,
    handler,
    // A new lead (and its contact) and one changed; a new opportunity and
    // one won; three new activities; a task completed and a new call task;
    // a new user.
    advance: () => {
      const now = Date.now();
      data.leads.push(makeLead(230, now - 2 * HOUR, now - 2 * HOUR));
      data.contacts.push(makeContact(230, 0, now - 2 * HOUR, now - 2 * HOUR));
      Object.assign(data.leads.find((l) => l.id === lead(25)), { status_id: 'stat_customer', status_label: 'Customer', date_updated: ts(now - HOUR) });
      data.opportunities.push(makeOpp(150, now - 3 * HOUR, now - 3 * HOUR, 0));
      const won = data.opportunities.find((o) => o.id === 'oppo_00050');
      Object.assign(won, { status_id: 'stat_o_won', status_label: 'Won', status_type: 'won', confidence: 100, date_won: ts(now).slice(0, 10), date_updated: ts(now - HOUR) });
      for (let k = 0; k < 3; k += 1) data.activities.push(makeActivity(420 + k, now - (3 - k) * HOUR));
      Object.assign(data.tasks.find((t) => t.id === 'task_00040'), { is_complete: true, view: 'archive', date_updated: ts(now - HOUR) });
      data.tasks.push(makeTask(130, now - 2 * HOUR, now - 2 * HOUR, 'outgoing_call'));
      data.users.push({ ...data.users[8], id: user(9), email: 'user9@example.com', first_name: 'First9', date_created: ts(now - HOUR), date_updated: ts(now - HOUR) });
    },
  };
};

module.exports = { createCloseApi, ORIGIN };
