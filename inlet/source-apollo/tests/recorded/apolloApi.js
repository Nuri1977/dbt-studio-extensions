'use strict';
// Recorded Apollo.io REST API for the tests, written by hand in the shape of
// Apollo's own API reference (docs.apollo.io); NOT captured from a real
// account.
//
// https://api.apollo.io/api/v1, signed in with the x-api-key header. Contacts
// and accounts are searched with POST and a JSON body (page, per_page,
// sort_by_field, sort_ascending); sequences and tasks with POST and the page
// in the query; deals, calls and users with GET. Every search answers
// { <records>, breadcrumbs, pagination: { page, per_page, total_entries,
// total_pages } } (calls and users with page and per_page as text), shows at
// most 100 to a page, and refuses to go past 50,000 records (deals past
// 10,000). Contact search sorts on contact_updated_at; calls take
// date_range[min] as a day. Stages and email accounts come whole; lists are a
// bare array. Errors as { error_details: { code, message }, error } and one
// 429 on the way (with retry-after).

const ORIGIN = 'https://api.apollo.io';
const API_KEY = 'sample-apollo-key-for-tests';
const TEAM = '6095a710bd01d100a506d4ac';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

const ts = (t) => (t === null || t === undefined ? null : new Date(t).toISOString());
const tsOffset = (t) => (t === null || t === undefined ? null : new Date(t).toISOString().replace('Z', '+00:00'));
// Apollo IDs are 24 hex digits.
const oid = (prefix, k) => `${prefix}${String(k.toString(16)).padStart(24 - prefix.length, '0')}`;
const user = (k) => oid('a0', k);
const fail = (status, code, message) => ({ status, json: { error_details: { code, message, suggestions: [], context: {} }, error: message } });

const createApolloApi = () => {
  let data;
  let calls = 0;

  const makeContact = (k, created, updated) => ({
    id: oid('c0', k),
    first_name: `First${k}`,
    last_name: `Last${k}`,
    name: `First${k} Last${k}`,
    title: k % 2 ? 'VP Sales' : 'Founder',
    headline: `Works at Company ${k % 120}`,
    email: `first${k}@company${k % 120}.example.com`,
    email_status: k % 4 ? 'verified' : 'unavailable',
    email_unsubscribed: k % 25 === 0,
    linkedin_url: `http://www.linkedin.com/in/person-${k}`,
    linkedin_uid: null,
    photo_url: null,
    organization_name: `Company ${k % 120}`,
    organization_id: oid('e0', k % 120),
    account_id: oid('b0', k % 120),
    person_id: oid('d0', k),
    contact_stage_id: oid('f0', k % 5),
    owner_id: user(k % 7),
    creator_id: user(0),
    source: k % 3 ? 'crm' : 'api',
    original_source: 'api',
    source_display_name: 'Created from API',
    present_raw_address: 'Skopje, North Macedonia',
    city: 'Skopje',
    state: null,
    country: 'North Macedonia',
    sanitized_phone: k % 3 ? `+3897000${String(k).padStart(4, '0')}` : null,
    phone_numbers: k % 3 ? [{ raw_number: `+389 70 00 ${k}`, sanitized_number: `+3897000${String(k).padStart(4, '0')}`, type: 'mobile', position: 0, status: 'no_status', dnc_status: null }] : [],
    contact_emails: [{ email: `first${k}@company${k % 120}.example.com`, email_status: 'verified', position: 0, free_domain: false }],
    label_ids: k % 10 === 0 ? [oid('10', 1)] : [],
    emailer_campaign_ids: k % 6 === 0 ? [oid('20', k % 12)] : [],
    contact_campaign_statuses: k % 6 === 0 ? [{ id: oid('21', k), emailer_campaign_id: oid('20', k % 12), status: 'active', added_at: ts(created + HOUR), current_step_position: 1 }] : [],
    typed_custom_fields: k % 4 === 0 ? { [oid('30', 1)]: 'Inbound', [oid('30', 2)]: 10 + k } : {},
    crm_id: null,
    salesforce_id: null,
    hubspot_vid: null,
    existence_level: 'full',
    last_activity_date: k % 2 ? ts(updated - 2 * HOUR) : null,
    created_at: ts(created),
    updated_at: ts(updated),
  });

  const makeAccount = (k, created) => ({
    id: oid('b0', k),
    name: `Company ${k}`,
    domain: `company${k}.example.com`,
    website_url: `http://www.company${k}.example.com`,
    linkedin_url: k % 2 ? `http://www.linkedin.com/company/company-${k}` : null,
    team_id: TEAM,
    organization_id: k % 5 ? oid('e0', k) : null,
    account_stage_id: oid('f1', k % 4),
    source: 'api',
    original_source: 'api',
    source_display_name: 'Created from API',
    creator_id: null,
    owner_id: user(k % 7),
    parent_account_id: null,
    phone: `555-555-${String(k).padStart(4, '0')}`,
    phone_status: 'no_status',
    sanitized_phone: `+1555555${String(k).padStart(4, '0')}`,
    hubspot_id: null,
    salesforce_id: null,
    crm_owner_id: null,
    crm_record_url: null,
    account_playbook_statuses: [],
    account_rule_config_statuses: [],
    existence_level: 'full',
    label_ids: k % 9 === 0 ? [oid('10', 2)] : [],
    typed_custom_fields: k % 3 === 0 ? { [oid('30', 3)]: 'Enterprise' } : {},
    custom_field_errors: {},
    modality: 'account',
    contact_emailer_campaign_ids: [],
    contact_campaign_status_tally: {},
    num_contacts: 1 + (k % 3),
    last_activity_date: k % 2 ? ts(created + 3 * DAY) : null,
    show_intent: false,
    created_at: ts(created),
  });

  const makeDeal = (k, created) => {
    const closed = k % 5 === 0;
    const won = closed && k % 10 === 0;
    const amount = 1000 * (k + 1);
    return {
      id: oid('60', k),
      team_id: TEAM,
      owner_id: user(k % 7),
      salesforce_owner_id: null,
      amount,
      closed_date: tsOffset(created + 30 * DAY),
      account_id: oid('b0', k % 120),
      description: k % 3 ? null : `Deal ${k} notes`,
      is_closed: closed,
      is_won: won,
      name: `Deal ${k}`,
      stage_name: null,
      opportunity_stage_id: oid('f2', closed ? (won ? 4 : 5) : k % 4),
      source: 'api',
      salesforce_id: null,
      created_at: ts(created),
      actual_close_date: closed ? tsOffset(created + 20 * DAY) : null,
      next_step: null,
      next_step_date: null,
      closed_lost_reason: closed && !won ? 'Budget' : null,
      closed_won_reason: won ? 'Best fit' : null,
      forecast_category: closed ? (won ? 'closed' : 'omitted') : 'pipeline',
      deal_probability: won ? 100 : closed ? 0 : 25,
      created_by_id: user(0),
      crm_id: null,
      opportunity_pipeline_id: oid('f3', 0),
      stage_updated_at: tsOffset(created + DAY),
      exchange_rate_code: 'USD',
      exchange_rate_value: 1,
      amount_in_team_currency: amount,
      forecasted_revenue: won ? amount : closed ? 0 : amount * 0.25,
      last_activity_date: ts(created + 2 * DAY),
      existence_level: 'full',
      typed_custom_fields: {},
      opportunity_rule_config_statuses: [],
      opportunity_contact_roles: k % 4 === 0 ? [{ contact_id: oid('c0', k), role: 'Decision Maker' }] : [],
      currency: { name: 'US Dollar', iso_code: 'USD', symbol: '$' },
      account: { id: oid('b0', k % 120), name: `Company ${k % 120}`, domain: `company${k % 120}.example.com` },
    };
  };

  const makeSequence = (k) => ({
    id: oid('20', k),
    name: `Sequence ${k}`,
    archived: k === 11,
    created_at: ts(T0 - (100 - k) * DAY),
    emailer_schedule_id: oid('22', 0),
    max_emails_per_day: null,
    user_id: user(k % 7),
    same_account_reply_policy_cd: null,
    sequence_by_exact_daytime: null,
    active: k % 3 !== 0,
    label_ids: [],
    last_used_at: k % 2 ? ts(T0 + k * DAY) : null,
    num_steps: 3 + (k % 4),
    creation_type: 'new',
    unique_scheduled: 10 * k,
    unique_delivered: 9 * k,
    unique_bounced: k % 3,
    unique_opened: 5 * k,
    unique_replied: k,
    unique_clicked: 2 * k,
    unique_unsubscribed: 0,
    bounce_rate: k ? (k % 3) / (9 * k) : 0,
    open_rate: k ? 0.55 : 0,
    click_rate: k ? 0.2 : 0,
    reply_rate: k ? 0.11 : 0,
    sharing_permission: { visibility: k % 4 ? 'everyone' : 'restricted', access_type: k % 4 ? 'can_view' : null, object_type: 'EmailerCampaign', object_id: oid('20', k), is_owner: true, owner_id: user(k % 7), sharing_accesses: [] },
  });

  const TASK_TYPES = ['call', 'action_item', 'outreach_manual_email', 'linkedin_step_connect'];
  const makeTask = (k, created) => ({
    id: oid('70', k),
    user_id: user(k % 7),
    created_at: ts(created),
    completed_at: k % 4 === 0 ? ts(created + DAY) : null,
    note: k % 3 ? `Follow up ${k}` : null,
    skipped_at: null,
    due_at: ts(created + 2 * DAY),
    due_date: ts(created + 2 * DAY).slice(0, 10),
    adherence_status: k % 4 === 0 ? 'on_time' : 'open',
    type: TASK_TYPES[k % 4],
    priority: ['low', 'medium', 'high'][k % 3],
    status: k % 4 === 0 ? 'completed' : 'scheduled',
    answered: null,
    contact_id: oid('c0', k % 260),
    person_id: null,
    account_id: oid('b0', k % 120),
    organization_id: null,
    emailer_campaign_id: k % 5 === 0 ? oid('20', k % 12) : null,
    title: `Task ${k}`,
    opportunity_id: null,
    creator_id: user(0),
    persona_ids: [],
    playbook_step_ids: [],
    starred_by_user_ids: [],
  });

  const makeCall = (k, at) => ({
    id: oid('80', k),
    user_id: user(k % 7),
    account_id: oid('b0', k % 120),
    contact_id: oid('c0', k % 260),
    voice_setting_id: oid('81', 0),
    phone_call_outcome_id: k % 2 ? oid('82', k % 3) : null,
    phone_call_purpose_id: null,
    recording_url: k % 3 ? null : `https://recordings.example.com/${k}.mp3`,
    twilio_call_sid: `CA${String(k).padStart(32, '0')}`,
    inbound: k % 5 === 0,
    from_number: '+15735550189',
    to_number: `+1415555${String(k).padStart(4, '0')}`,
    start_time: tsOffset(at),
    end_time: tsOffset(at + (30 + k) * 1000),
    logged: true,
    note: null,
    status: k % 4 ? 'completed' : 'no-answer',
    opportunity_id: null,
    voicemail_dropped: false,
    transcribed: k % 2 === 0,
    transcribing: false,
    transcription_progress: 0,
    note_text: k % 2 ? `Call ${k}` : '',
    duration: 30 + k,
    conversation_id: null,
  });

  const makeUser = (k) => ({
    id: user(k),
    team_id: TEAM,
    first_name: `User${k}`,
    last_name: `Seller${k}`,
    title: k ? 'Account Executive' : 'Head of Sales',
    email: `user${k}@rosetta.example.com`,
    created_at: ts(T0 - (300 - k) * DAY),
    deleted: false,
    name: `User${k} Seller${k}`,
    permission_set_id: oid('90', k ? 1 : 0),
    subteam_ids: [],
    current_email_verified: true,
  });

  const build = () => {
    // Contacts: 260, one changed every 6 hours from 2025; the 20 oldest last
    // changed in 2024.
    const contacts = Array.from({ length: 260 }, (_, k) => {
      const updated = k < 20 ? T0 - (40 - k) * DAY : T0 + (k - 20) * 6 * HOUR + 7 * 60 * 1000 + 423;
      return makeContact(k, updated - 10 * DAY, updated);
    });
    const accounts = Array.from({ length: 230 }, (_, k) => makeAccount(k, T0 - 200 * DAY + k * 13 * HOUR));
    const deals = Array.from({ length: 140 }, (_, k) => makeDeal(k, T0 + k * DAY + 5 * HOUR));
    const sequences = Array.from({ length: 12 }, (_, k) => makeSequence(k));
    const tasks = Array.from({ length: 180 }, (_, k) => makeTask(k, T0 + k * 9 * HOUR));
    // Calls: 150, one every 10 hours; the 30 oldest made in December 2024.
    const phoneCalls = Array.from({ length: 150 }, (_, k) => makeCall(k, k < 30 ? T0 - (30 - k) * 10 * HOUR - 3 * HOUR : T0 + (k - 30) * 10 * HOUR + 4 * HOUR));
    const users = Array.from({ length: 7 }, (_, k) => makeUser(k));
    const emailAccounts = Array.from({ length: 5 }, (_, k) => ({
      aliases: [],
      id: oid('a1', k),
      user_id: user(k),
      email: `user${k}@rosetta.example.com`,
      type: k % 2 ? 'outlook' : 'gmail',
      active: k !== 4,
      default: true,
      seconds_delay_between_emails: 600,
      provider_display_name: k % 2 ? 'Outlook' : 'Gmail',
      last_synced_at: tsOffset(T0 + k * HOUR),
      revoked_at: null,
      created_at: ts(T0 - 100 * DAY),
      email_daily_threshold: 50,
      deliverability_score: { id: oid('a2', k), deliverability_score: 70 + k, domain_health_score: 5 },
      max_outbound_emails_per_hour: 6,
      mailwarming_status: 'never_started',
      active_campaigns_count: k,
      signature_html: `<div>User${k}</div>`,
    }));
    const lists = Array.from({ length: 6 }, (_, k) => ({
      _id: oid('10', k),
      id: oid('10', k),
      key: oid('10', k),
      cached_count: 10 * k,
      concurrency_locks: {},
      created_at: ts(T0 - (50 - k) * DAY),
      modality: ['contacts', 'accounts', 'emailer_campaigns'][k % 3],
      name: `List ${k}`,
      need_cached_count_update: false,
      needs_count_update_at: null,
      rule_config_template_id: null,
      team_id: TEAM,
      updated_at: ts(T0 + k * DAY),
      user_id: user(k % 7),
    }));
    const contactStages = ['New', 'Cold', 'Approaching', 'Replied', 'Interested'].map((name, k) => ({ id: oid('f0', k), team_id: TEAM, display_name: name, name, display_order: k, ignore_trigger_override: null, category: k === 4 ? 'succeeded' : 'in_progress', is_meeting_set: null }));
    const accountStages = ['Cold', 'Current Client', 'Active Opportunity', 'Do Not Prospect'].map((name, k) => ({ id: oid('f1', k), team_id: TEAM, display_name: name, name, display_order: k, default_exclude_for_leadgen: k === 3, category: k === 1 ? 'succeeded' : k === 3 ? 'failed' : null, is_meeting_set: null }));
    const dealStages = ['Discovery', 'Demo', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost'].map((name, k) => ({
      id: oid('f2', k),
      team_id: TEAM,
      name,
      display_order: k,
      forecast_category_cd: k === 4 ? 'closed' : k === 5 ? 'omitted' : 'pipeline',
      is_won: k === 4,
      is_closed: k >= 4,
      probability: [10, 25, 50, 75, 100, 0][k],
      description: '',
      salesforce_id: null,
      is_meeting_set: null,
      opportunity_pipeline_id: oid('f3', 0),
      is_editable: true,
      type: 'standard',
    }));
    data = { contacts, accounts, deals, sequences, tasks, phoneCalls, users, emailAccounts, lists, contactStages, accountStages, dealStages };
  };
  build();

  // A search page: page and per_page come from the body or the query (as
  // numbers or text); Apollo shows at most 100 to a page and 50,000 records.
  const search = (key, rows, from, { text = false, cap = 50000 } = {}) => {
    const pageNo = from.page === undefined || from.page === null ? 1 : Number(from.page);
    const perPage = from.per_page === undefined || from.per_page === null ? 25 : Number(from.per_page);
    if (!Number.isInteger(pageNo) || pageNo < 1 || !Number.isInteger(perPage) || perPage < 1) return { status: 422, json: { error: 'Invalid page or per_page' } };
    if (perPage > 100) return { status: 422, json: { error: 'per_page must be at most 100' } };
    if (pageNo * perPage > cap) return { status: 422, json: { error: 'Page * per page number is over threshold' } };
    const out = rows.slice((pageNo - 1) * perPage, pageNo * perPage);
    const pagination = { page: text ? String(pageNo) : pageNo, per_page: text ? String(perPage) : perPage, total_entries: rows.length, total_pages: Math.ceil(rows.length / perPage) };
    return { json: { breadcrumbs: [], partial_results_only: false, has_join: false, disable_eu_prospecting: false, partial_results_limit: 10000, pagination, [key]: out, num_fetch_result: null } };
  };

  const sortBy = (rows, field, ascending) => {
    const out = rows.slice().sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : a.id < b.id ? -1 : 1));
    return ascending ? out : out.reverse();
  };
  const queryOf = (req) => Object.fromEntries(req.query.entries());
  const truthy = (v) => v === true || v === 'true';

  const handler = (req) => {
    if (req.headers['x-api-key'] !== API_KEY) return fail(401, 'AUTH.AUTHENTICATION.API_KEY_INVALID', 'Invalid access credentials.');
    calls += 1;
    if (calls === 7) {
      return {
        status: 429,
        headers: { 'retry-after': '1', 'x-rate-limit-minute': '50', 'x-minute-requests-left': '0' },
        json: { error_details: { code: 'USAGE.RATE_LIMIT.API_RATE_LIMIT_EXCEEDED', message: 'You have made more API requests than your plan allows in this time window.', context: { window: { value: 'minute' } } }, error: 'The maximum number of api calls allowed for api/v1/contacts/search is 50 times per minute.' },
      };
    }
    const p = req.path.replace(/^\/api\/v1/, '');
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const q = queryOf(req);
    if (p === '/users/api_profile' && req.method === 'GET') {
      const u = data.users[0];
      return { json: { id: u.id, team_id: TEAM, first_name: u.first_name, last_name: u.last_name, title: u.title, email: u.email } };
    }
    if (p === '/contacts/search' && req.method === 'POST') {
      const allowed = ['contact_last_activity_date', 'contact_email_last_opened_at', 'contact_email_last_clicked_at', 'contact_created_at', 'contact_updated_at'];
      if (body.sort_by_field && !allowed.includes(body.sort_by_field)) return { status: 422, json: { error: `Invalid sort_by_field ${body.sort_by_field}` } };
      const field = (body.sort_by_field || 'contact_created_at').replace(/^contact_/, '');
      return search('contacts', sortBy(data.contacts, field === 'last_activity_date' ? field : field, truthy(body.sort_ascending)), body);
    }
    if (p === '/accounts/search' && req.method === 'POST') {
      const allowed = ['account_last_activity_date', 'account_created_at', 'account_updated_at'];
      if (body.sort_by_field && !allowed.includes(body.sort_by_field)) return { status: 422, json: { error: `Invalid sort_by_field ${body.sort_by_field}` } };
      return search('accounts', sortBy(data.accounts, (body.sort_by_field || 'account_created_at').replace(/^account_/, ''), truthy(body.sort_ascending)), body);
    }
    if (p === '/opportunities/search' && req.method === 'GET') {
      const field = (q.sort_by_field || 'opportunity_created_at').replace(/^opportunity_/, '');
      if (!['created_at', 'updated_at', 'close_date', 'amount', 'is_closed', 'is_won'].includes(field)) return { status: 422, json: { error: `Invalid sort_by_field ${q.sort_by_field}` } };
      return search('opportunities', sortBy(data.deals, field === 'close_date' ? 'closed_date' : field, truthy(q.sort_ascending)), q, { cap: 10000 });
    }
    if (p === '/emailer_campaigns/search' && req.method === 'POST') return search('emailer_campaigns', data.sequences, q);
    if (p === '/tasks/search' && req.method === 'POST') {
      if (q.sort_by_field && !['task_due_at', 'task_priority'].includes(q.sort_by_field)) return { status: 422, json: { error: `Invalid sort_by_field ${q.sort_by_field}` } };
      return search('tasks', sortBy(data.tasks, 'due_at', false), q);
    }
    if (p === '/phone_calls/search' && req.method === 'GET') {
      let rows = data.phoneCalls.slice().sort((a, b) => (a.start_time < b.start_time ? 1 : -1));
      const min = q['date_range[min]'];
      if (min !== undefined) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(min)) return { status: 422, json: { error: 'date_range[min] must be YYYY-MM-DD' } };
        rows = rows.filter((c) => c.start_time.slice(0, 10) >= min);
      }
      return search('phone_calls', rows, q, { text: true });
    }
    if (p === '/users/search' && req.method === 'GET') return search('users', data.users, q, { text: true });
    if (p === '/email_accounts' && req.method === 'GET') return { json: { email_accounts: data.emailAccounts } };
    if (p === '/labels' && req.method === 'GET') return { json: data.lists };
    if (p === '/contact_stages' && req.method === 'GET') return { json: { contact_stages: data.contactStages } };
    if (p === '/account_stages' && req.method === 'GET') return { json: { account_stages: data.accountStages } };
    if (p === '/opportunity_stages' && req.method === 'GET') return { json: { opportunity_stages: data.dealStages } };
    return { status: 404, json: { error: 'Not found' } };
  };

  return {
    apiKey: API_KEY,
    handler,
    // A new contact and one changed; a new account; a new deal and one won;
    // two new tasks; three new calls; a new user and a new list.
    advance: () => {
      const now = Date.now();
      data.contacts.push(makeContact(260, now - 2 * HOUR, now - 2 * HOUR));
      Object.assign(data.contacts.find((c) => c.id === oid('c0', 100)), { title: 'Chief Revenue Officer', contact_stage_id: oid('f0', 4), updated_at: ts(now - HOUR) });
      data.accounts.push(makeAccount(230, now - 3 * HOUR));
      data.deals.push(makeDeal(140, now - 4 * HOUR));
      Object.assign(data.deals.find((d) => d.id === oid('60', 7)), { is_closed: true, is_won: true, deal_probability: 100, opportunity_stage_id: oid('f2', 4), closed_won_reason: 'Signed' });
      data.tasks.push(makeTask(180, now - 5 * HOUR), makeTask(181, now - 4 * HOUR));
      for (let k = 0; k < 3; k += 1) data.phoneCalls.push(makeCall(150 + k, now - (3 - k) * HOUR));
      data.users.push(makeUser(7));
      data.lists.push({ ...data.lists[0], _id: oid('10', 6), id: oid('10', 6), key: oid('10', 6), name: 'List 6', created_at: ts(now - HOUR), updated_at: ts(now - HOUR) });
    },
  };
};

module.exports = { createApolloApi, ORIGIN };
