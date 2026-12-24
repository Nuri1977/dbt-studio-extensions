'use strict';
// Recorded Salesloft REST API (v2) for the tests, written by hand in the
// shape of Salesloft's own API reference (developers.salesloft.com); NOT
// captured from a real account.
//
// https://api.salesloft.com/v2, signed in with the API key as a Bearer token.
// Every answer keeps its records under data; lists add metadata with
// filtering, paging ({ per_page, current_page, next_page, prev_page }) and
// sorting. Lists take per_page (1 to 100, default 25) and page, sort_by and
// sort_direction (ASC or DESC, default updated_at DESC), and
// updated_at[gt|gte|lt|lte] compared to the microsecond. Related records come
// as { id, _href }. Times are ISO 8601 with microseconds. Errors as
// { error } (401, 403, 404) or { errors: { field: [...] } } (422), and one 429
// on the way (with retry-after).

const ORIGIN = 'https://api.salesloft.com';
const API_KEY = 'ak_sample-salesloft-key-for-tests';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

// Times with microseconds: a millisecond time and the microseconds after it.
const ts = (t, micro = 0) => (t === null || t === undefined ? null : new Date(t).toISOString().replace('Z', `${String(micro).padStart(3, '0')}Z`));
// A time with microseconds as a number of microseconds, for comparing.
const micros = (text) => {
  const m = /^(.*T\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(Z|[+-]\d\d:\d\d)?$/.exec(text);
  if (!m) return NaN;
  const frac = (m[2] || '').padEnd(6, '0');
  return Date.parse(`${m[1]}${m[3] || 'Z'}`) * 1000 + Number(frac);
};
const ref = (kind, id) => (id === null || id === undefined ? null : { id, _href: `https://api.salesloft.com/v2/${kind}/${id}` });
const fail = (status, error) => ({ status, json: { error } });

const createSalesloftApi = () => {
  let data;
  let calls = 0;

  const makePerson = (k, created, updated) => ({
    id: 1000 + k,
    created_at: ts(created, 111),
    updated_at: ts(updated, 456),
    last_contacted_at: k % 2 ? ts(updated - HOUR, 0) : null,
    last_replied_at: k % 5 === 0 ? ts(updated - 2 * HOUR, 0) : null,
    first_name: `First${k}`,
    last_name: `Last${k}`,
    display_name: `First${k} Last${k}`,
    email_address: `first${k}@company${k % 100}.example.com`,
    full_email_address: `"First${k} Last${k}" <first${k}@company${k % 100}.example.com>`,
    secondary_email_address: null,
    personal_email_address: null,
    phone: k % 3 ? `+1 555 010 ${String(k).padStart(4, '0')}` : null,
    phone_extension: null,
    home_phone: null,
    mobile_phone: k % 4 ? null : `+1 555 020 ${String(k).padStart(4, '0')}`,
    linkedin_url: `https://www.linkedin.com/in/person-${k}`,
    title: k % 2 ? 'Director of Operations' : 'CEO',
    city: 'Skopje',
    state: null,
    country: 'MK',
    work_city: 'Skopje',
    work_state: null,
    work_country: 'MK',
    crm_url: null,
    crm_id: null,
    crm_object_type: null,
    owner_crm_id: null,
    person_company_name: `Company ${k % 100}`,
    person_company_website: `https://company${k % 100}.example.com`,
    person_company_industry: ['Software', 'Retail', 'Health'][k % 3],
    do_not_contact: k % 40 === 0,
    bouncing: false,
    locale: 'Europe/Skopje',
    personal_website: null,
    twitter_handle: null,
    last_contacted_type: k % 2 ? 'Email' : null,
    job_seniority: ['director', 'executive', 'manager'][k % 3],
    custom_fields: k % 4 === 0 ? { Source: 'Webinar', Seats: String(5 + k) } : {},
    tags: k % 6 === 0 ? ['hot'] : [],
    contact_restrictions: [],
    success_count: 0,
    eu_resident: true,
    counts: { emails_sent: k % 7, emails_viewed: k % 5, emails_clicked: k % 3, emails_replied_to: k % 2, emails_bounced: 0, calls: k % 4 },
    account: ref('accounts', 500 + (k % 100)),
    owner: ref('users', 1 + (k % 12)),
    last_contacted_by: k % 2 ? ref('users', 1 + (k % 12)) : null,
    import: null,
    person_stage: ref('person_stages', 1 + (k % 6)),
    most_recent_cadence: k % 3 === 0 ? ref('cadences', 300 + (k % 30)) : null,
    last_completed_step_cadence: null,
    last_completed_step: null,
  });

  const makeAccount = (k, created, updated) => ({
    id: 500 + k,
    created_at: ts(created, 222),
    updated_at: ts(updated, 789),
    archived_at: null,
    name: `Company ${k}`,
    domain: `company${k}.example.com`,
    conversational_name: `Company ${k}`,
    description: k % 3 ? `Makes thing ${k}` : null,
    phone: `+1 555 030 ${String(k).padStart(4, '0')}`,
    website: `https://company${k}.example.com`,
    linkedin_url: null,
    twitter_handle: null,
    street: `${k} Main St`,
    city: 'Skopje',
    state: null,
    postal_code: '1000',
    country: 'MK',
    locale: 'Europe/Skopje',
    industry: ['Software', 'Retail', 'Health'][k % 3],
    company_type: 'Private',
    founded: String(1990 + (k % 30)),
    revenue_range: '$1M-$10M',
    size: '51-200',
    crm_id: null,
    crm_url: null,
    crm_object_type: null,
    owner_crm_id: null,
    last_contacted_at: k % 2 ? ts(updated - DAY, 0) : null,
    last_contacted_type: k % 2 ? 'Call' : null,
    do_not_contact: false,
    custom_fields: k % 5 === 0 ? { Tier: 'Enterprise' } : {},
    tags: [],
    counts: { people: 1 + (k % 4) },
    owner: ref('users', 1 + (k % 12)),
    creator: ref('users', 1),
    last_contacted_by: null,
    last_contacted_person: null,
    company_stage: ref('account_stages', 1 + (k % 3)),
    account_tier: k % 2 ? ref('account_tiers', 1) : null,
    user_relationships: [],
  });

  const makeCadence = (k, created, updated) => ({
    id: 300 + k,
    created_at: ts(created, 333),
    updated_at: ts(updated, 444),
    archived_at: k === 29 ? ts(updated, 0) : null,
    team_cadence: k % 2 === 0,
    shared: k % 3 === 0,
    remove_bounces_enabled: true,
    remove_replies_enabled: true,
    opt_out_link_included: true,
    draft: false,
    cadence_framework_id: null,
    cadence_function: ['outbound', 'inbound', 'event', 'other'][k % 4],
    name: `Cadence ${k}`,
    tags: k % 5 === 0 ? ['q1'] : [],
    creator: ref('users', 1),
    owner: ref('users', 1 + (k % 12)),
    bounced_stage: null,
    replied_stage: null,
    added_stage: null,
    finished_stage: null,
    counts: { cadence_people: 10 + k, people_acted_on_count: k, target_daily_people: 0, opportunities_created: k % 4, meetings_booked: k % 3 },
  });

  const STATES = ['active', 'active', 'scheduled', 'completed', 'removed'];
  const makeMembership = (k, created, updated) => ({
    id: 7000 + k,
    added_at: ts(created, 0),
    created_at: ts(created, 0),
    updated_at: ts(updated, 555),
    person_deleted: false,
    currently_on_cadence: STATES[k % 5] !== 'completed' && STATES[k % 5] !== 'removed',
    current_state: STATES[k % 5],
    cadence: ref('cadences', 300 + (k % 30)),
    person: ref('people', 1000 + (k % 260)),
    user: ref('users', 1 + (k % 12)),
    latest_action: k % 2 ? ref('actions', 90000 + k) : null,
    counts: { views: k % 6, clicks: k % 3, replies: k % 2, calls: k % 4, sent_emails: 1 + (k % 5), bounces: 0 },
  });

  const makeCall = (k, at) => ({
    id: 20000 + k,
    to: `+1555040${String(k).padStart(4, '0')}`,
    duration: 20 + k,
    sentiment: ['Interested', 'Not Interested', null][k % 3],
    disposition: ['Connected', 'No Answer', 'Left Voicemail'][k % 3],
    created_at: ts(at, 0),
    updated_at: ts(at + 60 * 1000, 666),
    recordings: k % 3 === 0 ? [{ url: `https://recordings.example.com/${k}.mp3`, recording_status: 'completed', status: 'completed' }] : [],
    user: ref('users', 1 + (k % 12)),
    action: k % 2 ? { id: 90000 + k } : null,
    called_person: ref('people', 1000 + (k % 260)),
    crm_activity: null,
    note: k % 4 === 0 ? ref('notes', 40000 + k) : null,
    cadence: k % 2 ? ref('cadences', 300 + (k % 30)) : null,
    step: k % 2 ? ref('steps', 600 + (k % 120)) : null,
    task: null,
  });

  const makeEmail = (k, at) => ({
    id: 30000 + k,
    created_at: ts(at, 0),
    updated_at: ts(at + 5 * 60 * 1000, 777),
    recipient_email_address: `first${k % 260}@company${k % 100}.example.com`,
    status: k % 20 === 0 ? 'failed' : 'sent',
    bounced: k % 50 === 0,
    send_after: null,
    sent_at: k % 20 === 0 ? null : ts(at, 0),
    view_tracking: true,
    click_tracking: k % 2 === 0,
    headers: { cc: '', bcc: '' },
    personalization: String(k % 100),
    subject: `Quick question ${k}`,
    counts: { clicks: k % 3, views: k % 5, replies: k % 7 === 0 ? 1 : 0, unique_devices: 1, unique_locations: 1, attachments: 0 },
    user: ref('users', 1 + (k % 12)),
    recipient: ref('people', 1000 + (k % 260)),
    mailing: { id: 80000 + k },
    action: k % 2 ? { id: 91000 + k } : null,
    task: null,
    crm_activity: null,
    cadence: k % 2 ? ref('cadences', 300 + (k % 30)) : null,
    step: k % 2 ? ref('steps', 600 + (k % 120)) : null,
    email_template: k % 3 === 0 ? ref('email_templates', 10 + (k % 4)) : null,
    additional_recipients: [],
  });

  const makeNote = (k, created, updated) => ({
    id: 40000 + k,
    content: `Talked about pricing ${k}`,
    created_at: ts(created, 0),
    updated_at: ts(updated, 888),
    associated_with: { type: k % 3 === 0 ? 'account' : 'person', id: k % 3 === 0 ? 500 + (k % 100) : 1000 + (k % 260), _href: null },
    user: ref('users', 1 + (k % 12)),
    call: k % 4 === 0 ? ref('activities/calls', 20000 + k) : null,
  });

  const makeUser = (k) => ({
    id: 1 + k,
    guid: `0863ed13-7120-479b-8650-${String(k).padStart(12, '0')}`,
    created_at: ts(T0 - (300 - k) * DAY, 0),
    updated_at: ts(T0 + k * DAY, 0),
    name: `User${k} Seller${k}`,
    first_name: `User${k}`,
    last_name: `Seller${k}`,
    job_role: k ? 'Sales Development' : 'Sales Manager',
    active: k !== 11,
    time_zone: 'Europe/Skopje',
    slack_username: null,
    twitter_handle: null,
    email: `user${k}@rosetta.example.com`,
    email_client_email_address: `user${k}@rosetta.example.com`,
    sending_email_address: `user${k}@rosetta.example.com`,
    from_address: null,
    full_email_address: `"User${k} Seller${k}" <user${k}@rosetta.example.com>`,
    work_country: 'MK',
    seat_package: 'prospect',
    team: ref('team', 7),
    group: ref('groups', 1 + (k % 2)),
    role: { id: k ? 'User' : 'Admin' },
  });

  const makeStep = (k) => ({
    id: 600 + k,
    created_at: ts(T0 - (200 - k) * HOUR, 0),
    updated_at: ts(T0 - (100 - k) * HOUR, 0),
    disabled: k % 17 === 0,
    type: ['email', 'phone', 'other', 'integration'][k % 4],
    name: `Step ${k % 4}`,
    display_name: `Day ${1 + (k % 4)}: Step ${(k % 4) + 1}`,
    day: 1 + (k % 4),
    step_number: (k % 4) + 1,
    multitouch_enabled: false,
    details: { id: 5000 + k, _href: null },
    cadence: ref('cadences', 300 + Math.floor(k / 4)),
  });

  const build = () => {
    // People: 260, one changed every 6 hours from 2025; the 20 oldest last
    // changed in 2024.
    const people = Array.from({ length: 260 }, (_, k) => {
      const updated = k < 20 ? T0 - (40 - k) * DAY : T0 + (k - 20) * 6 * HOUR + 7 * 60 * 1000;
      return makePerson(k, updated - 30 * DAY, updated);
    });
    // Accounts: 150, one every 12 hours; the 10 oldest changed in 2024.
    const accounts = Array.from({ length: 150 }, (_, k) => {
      const updated = k < 10 ? T0 - (20 - k) * DAY : T0 + (k - 10) * 12 * HOUR + 3 * 60 * 1000;
      return makeAccount(k, updated - 60 * DAY, updated);
    });
    // Cadences: 30, one a day; the 5 oldest changed in 2024.
    const cadences = Array.from({ length: 30 }, (_, k) => {
      const updated = k < 5 ? T0 - (10 - k) * DAY : T0 + (k - 5) * DAY + 2 * HOUR;
      return makeCadence(k, updated - 90 * DAY, updated);
    });
    // Cadence memberships: 320, one every 4 hours; the 20 oldest in 2024.
    const memberships = Array.from({ length: 320 }, (_, k) => {
      const updated = k < 20 ? T0 - (25 - k) * DAY : T0 + (k - 20) * 4 * HOUR + 11 * 60 * 1000;
      return makeMembership(k, updated - 2 * DAY, updated);
    });
    // Calls: 180, one every 8 hours; the 30 oldest in December 2024.
    const callRows = Array.from({ length: 180 }, (_, k) => makeCall(k, k < 30 ? T0 - (31 - k) * DAY : T0 + (k - 30) * 8 * HOUR + 9 * 60 * 1000));
    // Emails: 210, one every 5 hours, all from 2025.
    const emails = Array.from({ length: 210 }, (_, k) => makeEmail(k, T0 + k * 5 * HOUR + 13 * 60 * 1000));
    // Notes: 90, one every 15 hours; the 10 oldest in 2024.
    const notes = Array.from({ length: 90 }, (_, k) => {
      const updated = k < 10 ? T0 - (15 - k) * DAY : T0 + (k - 10) * 15 * HOUR + 17 * 60 * 1000;
      return makeNote(k, updated - HOUR, updated);
    });
    const users = Array.from({ length: 12 }, (_, k) => makeUser(k));
    const steps = Array.from({ length: 120 }, (_, k) => makeStep(k));
    const personStages = ['Cold', 'Contacted', 'Replied', 'Meeting Set', 'Customer', 'Not Interested'].map((name, k) => ({ id: 1 + k, name, order: k, created_at: ts(T0 - 400 * DAY, 0), updated_at: ts(T0 - 400 * DAY, 0) }));
    data = { people, accounts, cadences, memberships, calls: callRows, emails, notes, users, steps, personStages };
  };
  build();

  const SORTS = {
    '/people': ['created_at', 'updated_at', 'last_contacted_at', 'name', 'title', 'job_seniority', 'call_count', 'sent_emails', 'clicked_emails', 'replied_emails', 'viewed_emails', 'account', 'cadence_stage_name'],
    '/accounts': ['created_at', 'updated_at', 'last_contacted_at', 'account_stage', 'account_stage_name', 'account_tier', 'account_tier_name', 'name', 'counts_people'],
    '/cadences': ['created_at', 'updated_at', 'name'],
    '/cadence_memberships': ['added_at', 'updated_at'],
    '/activities/calls': ['created_at', 'updated_at'],
    '/activities/emails': ['updated_at', 'recipient', 'send_time', 'account', 'subject', 'views', 'clicks', 'replies'],
    '/notes': ['created_at', 'updated_at'],
    '/users': ['id', 'email', 'name', 'group', 'role'],
    '/steps': ['updated_at'],
    '/person_stages': ['updated_at', 'created_at', 'name', 'order'],
  };

  // A list answer: filters on updated_at, sorting, then the page.
  const list = (req, path, rows) => {
    let out = rows;
    for (const [op, test] of [['gt', (a, b) => a > b], ['gte', (a, b) => a >= b], ['lt', (a, b) => a < b], ['lte', (a, b) => a <= b]]) {
      const raw = req.query.get(`updated_at[${op}]`);
      if (raw === null) continue; // eslint-disable-line no-continue
      const t = micros(raw);
      if (Number.isNaN(t)) return { status: 422, json: { errors: { [`updated_at[${op}]`]: ['is not a valid iso8601 timestamp'] } } };
      out = out.filter((r) => test(micros(r.updated_at), t));
    }
    const sortBy = req.query.get('sort_by') || (path === '/users' ? 'id' : 'updated_at');
    const direction = (req.query.get('sort_direction') || 'DESC').toUpperCase();
    if (!SORTS[path].includes(sortBy) && sortBy !== 'id') return { status: 422, json: { errors: { sort_by: ['is not a valid value'] } } };
    if (!['ASC', 'DESC'].includes(direction)) return { status: 422, json: { errors: { sort_direction: ['is not a valid value'] } } };
    const key = (r) => (sortBy.endsWith('_at') ? micros(r[sortBy]) : r[sortBy]);
    out = out.slice().sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.id - b.id));
    if (direction === 'DESC') out.reverse();
    // Out-of-range values are put back to the defaults, as Salesloft does.
    let perPage = Number(req.query.get('per_page') || 25);
    if (!Number.isInteger(perPage) || perPage < 1 || perPage > 100) perPage = 25;
    let page = Number(req.query.get('page') || 1);
    if (!Number.isInteger(page) || page < 1) page = 1;
    const slice = out.slice((page - 1) * perPage, page * perPage);
    const more = page * perPage < out.length;
    const filtering = Object.fromEntries([...req.query.entries()].filter(([k]) => k.startsWith('updated_at')));
    return {
      json: {
        metadata: { filtering, paging: { per_page: perPage, current_page: page, next_page: more ? page + 1 : null, prev_page: page > 1 ? page - 1 : null }, sorting: { sort_by: sortBy, sort_direction: `${direction} NULLS ${direction === 'ASC' ? 'FIRST' : 'LAST'}` } },
        data: slice,
      },
    };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${API_KEY}`) return fail(401, 'Not Authorized');
    calls += 1;
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1', 'x-ratelimit-remaining-minute': '0', 'x-ratelimit-endpoint-cost': '1' }, json: { error: 'Rate limit exceeded' } };
    if (req.method !== 'GET') return fail(404, 'Not Found');
    const p = req.path.replace(/^\/v2/, '');
    if (p === '/me') return { json: { data: { ...data.users[0], team: ref('team', 7) } } };
    const tables = { '/people': 'people', '/accounts': 'accounts', '/cadences': 'cadences', '/cadence_memberships': 'memberships', '/activities/calls': 'calls', '/activities/emails': 'emails', '/notes': 'notes', '/users': 'users', '/steps': 'steps', '/person_stages': 'personStages' };
    if (tables[p]) return list(req, p, data[tables[p]]);
    return fail(404, 'Not Found');
  };

  return {
    apiKey: API_KEY,
    handler,
    // A new person and one changed; a new account and one changed; a cadence
    // changed; two new cadence memberships; three new calls; two new emails
    // and one opened; a new note; a new user.
    advance: () => {
      const now = Date.now();
      data.people.push(makePerson(260, now - 2 * HOUR, now - 2 * HOUR));
      Object.assign(data.people.find((x) => x.id === 1100), { title: 'VP Sales', person_stage: ref('person_stages', 4), updated_at: ts(now - HOUR, 456) });
      data.accounts.push(makeAccount(150, now - 3 * HOUR, now - 3 * HOUR));
      Object.assign(data.accounts.find((x) => x.id === 540), { name: 'Company 40 Renamed', updated_at: ts(now - HOUR, 789) });
      Object.assign(data.cadences.find((x) => x.id === 310), { name: 'Cadence 10 (new copy)', updated_at: ts(now - HOUR, 444) });
      data.memberships.push(makeMembership(320, now - 2 * HOUR, now - 2 * HOUR), makeMembership(321, now - HOUR, now - HOUR));
      for (let k = 0; k < 3; k += 1) data.calls.push(makeCall(180 + k, now - (4 - k) * HOUR));
      data.emails.push(makeEmail(210, now - 3 * HOUR), makeEmail(211, now - 2 * HOUR));
      Object.assign(data.emails.find((x) => x.id === 30100), { counts: { ...data.emails[100].counts, views: 9 }, updated_at: ts(now - HOUR, 777) });
      data.notes.push(makeNote(90, now - HOUR, now - HOUR));
      data.users.push(makeUser(12));
    },
  };
};

module.exports = { createSalesloftApi, ORIGIN };
