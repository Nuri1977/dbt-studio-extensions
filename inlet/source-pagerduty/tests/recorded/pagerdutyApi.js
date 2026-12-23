'use strict';
// Recorded PagerDuty REST API v2 for the tests, written by hand in the shape
// of PagerDuty's own API reference; NOT captured from a real account.
//
// https://api.pagerduty.com (https://api.eu.pagerduty.com for the EU service
// region), "Authorization: Token token=<key>" and the versioned
// "Accept: application/vnd.pagerduty+json;version=2". Lists answer
// { <name>: [...], limit, offset, more, total } with classic paging: limit
// (default 25, at most 100) and offset, and offset + limit may not pass
// 10,000 (HTTP 400). /incidents and /log_entries take since and until (the
// range at most 6 months; incidents default to the last month), /incidents
// takes sort_by (incident_number, created_at, resolved_at or urgency, with
// :asc or :desc); time_zone renders times. Records refer to each other with
// reference objects { id, type, summary, self, html_url }. Errors as
// { error: { message, code, errors: [...] } } (2006 for a refused key), and
// one 429 Rate Limit Exceeded on the way.

const KEY = 'recorded-pagerduty-key';
const ORIGIN = 'https://api.pagerduty.com';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const BURST = Date.parse('2025-03-10T08:00:00Z');
const SIX_MONTHS = 183 * DAY;

const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const fail = (status, message, code, errors) => ({ status, json: { error: { message, code, ...(errors ? { errors } : {}) } } });
const ref = (type, id, summary, path) => ({ id, type: `${type}_reference`, summary, self: `${ORIGIN}/${path}/${id}`, html_url: `https://rosetta.pagerduty.com/${path}/${id}` });
const pad = (k, n = 4) => String(k).padStart(n, '0');

const createPagerDutyApi = () => {
  let data;
  let calls = 0;

  const serviceRef = (k) => ref('service', `PSVC${pad(k % 12, 3)}`, `Service ${k % 12}`, 'services');
  const userRef = (k) => ref('user', `PUSR${pad(k, 3)}`, `User ${k}`, 'users');
  const teamRef = (k) => ref('team', `PTEAM${k % 6}`, `Team ${k % 6}`, 'teams');
  const policyRef = (k) => ref('escalation_policy', `PEP${k % 8}`, `Policy ${k % 8}`, 'escalation_policies');
  const priorities = ['P1', 'P2', 'P3', 'P4', 'P5'].map((name, k) => ({ id: `PPRI${k}`, type: 'priority', summary: name, self: `${ORIGIN}/priorities/PPRI${k}`, name, description: ['Critical', 'High', 'Moderate', 'Low', 'Informational'][k] }));

  const incident = (k, at, status) => {
    const id = `PINC${pad(k, 5)}`;
    const resolved = status === 'resolved';
    return {
      id,
      type: 'incident',
      summary: `[#${1000 + k}] Error rate above threshold on service ${k % 12}`,
      self: `${ORIGIN}/incidents/${id}`,
      html_url: `https://rosetta.pagerduty.com/incidents/${id}`,
      incident_number: 1000 + k,
      title: `Error rate above threshold on service ${k % 12}`,
      description: `Error rate above threshold on service ${k % 12}`,
      created_at: iso(at),
      updated_at: iso(at + (resolved ? 2 * HOUR : 5 * 60 * 1000)),
      status,
      incident_key: `alert-${k}`,
      service: serviceRef(k),
      assignments: resolved ? [] : [{ at: iso(at), assignee: userRef(k % 130) }],
      assigned_via: 'escalation_policy',
      last_status_change_at: iso(at + (resolved ? 2 * HOUR : 5 * 60 * 1000)),
      resolved_at: resolved ? iso(at + 2 * HOUR) : null,
      first_trigger_log_entry: ref('trigger_log_entry', `RTRG${pad(k, 5)}`, 'Triggered through the API', 'log_entries'),
      alert_counts: { all: 1 + (k % 3), triggered: resolved ? 0 : 1, resolved: resolved ? 1 + (k % 3) : k % 3 },
      is_mergeable: true,
      incident_type: { name: 'incident_default' },
      escalation_policy: policyRef(k),
      teams: [teamRef(k)],
      pending_actions: resolved ? [] : [{ type: 'escalate', at: iso(at + 30 * 60 * 1000) }],
      acknowledgements: status === 'acknowledged' ? [{ at: iso(at + 10 * 60 * 1000), acknowledger: userRef(k % 130) }] : [],
      alert_grouping: null,
      last_status_change_by: status === 'triggered' ? serviceRef(k) : userRef(k % 130),
      priority: k % 4 === 0 ? { ...priorities[k % 5], type: 'priority' } : null,
      resolve_reason: null,
      conference_bridge: k % 10 === 0 ? { conference_number: '+1-415-555-1212,,,,1234#', conference_url: 'https://example.com/bridge' } : null,
      urgency: k % 3 ? 'high' : 'low',
    };
  };

  const logEntry = (id, kind, at, inc, extra = {}) => ({
    id,
    type: `${kind}_log_entry`,
    summary: { trigger: 'Triggered through the API.', acknowledge: 'Acknowledged by a user.', resolve: 'Resolved by a user.', notify: 'Notified a user by email.' }[kind],
    self: `${ORIGIN}/log_entries/${id}`,
    html_url: `https://rosetta.pagerduty.com/incidents/${inc.id}/log_entries/${id}`,
    created_at: iso(at),
    agent: kind === 'trigger' ? inc.service : userRef(inc.incident_number % 130),
    channel: kind === 'trigger' ? { type: 'api' } : kind === 'notify' ? { type: 'email', notification: { type: 'email_notification', address: 'oncall@example.com' } } : { type: 'website' },
    service: inc.service,
    incident: ref('incident', inc.id, inc.summary, 'incidents'),
    teams: inc.teams,
    contexts: [],
    ...(kind === 'trigger' ? { event_details: { description: inc.title } } : {}),
    ...(kind === 'notify' ? { user: userRef(inc.incident_number % 130) } : {}),
    ...extra,
  });

  // Each incident's log: a trigger, a notification, then an acknowledgement
  // or a resolution.
  const logOf = (inc, k) => {
    const at = Date.parse(inc.created_at);
    const out = [logEntry(`RTRG${pad(k, 5)}`, 'trigger', at, inc), logEntry(`RNTF${pad(k, 5)}`, 'notify', at + 60 * 1000, inc)];
    if (inc.status === 'acknowledged') out.push(logEntry(`RACK${pad(k, 5)}`, 'acknowledge', at + 10 * 60 * 1000, inc));
    if (inc.status === 'resolved') out.push(logEntry(`RRES${pad(k, 5)}`, 'resolve', at + 2 * HOUR, inc));
    return out;
  };

  const build = () => {
    // 20 incidents in December 2024 (before the start date), 380 every 20
    // hours from January 2025, and a burst of 120 within an hour on 10 March
    // 2025 (more than one page in one window).
    const incidents = [];
    for (let k = 0; k < 20; k += 1) incidents.push(incident(k, T0 - (20 - k) * DAY, 'resolved'));
    for (let k = 20; k < 400; k += 1) incidents.push(incident(k, T0 + (k - 20) * 20 * HOUR + 7 * 60 * 1000, k % 9 === 0 ? 'acknowledged' : k > 396 ? 'triggered' : 'resolved'));
    for (let k = 400; k < 520; k += 1) incidents.push(incident(k, BURST + (k - 400) * 30 * 1000, 'resolved'));
    const logEntries = incidents.flatMap((inc, i) => logOf(inc, i));
    const services = Array.from({ length: 12 }, (_, k) => ({
      id: `PSVC${pad(k, 3)}`,
      type: 'service',
      summary: `Service ${k}`,
      self: `${ORIGIN}/services/PSVC${pad(k, 3)}`,
      html_url: `https://rosetta.pagerduty.com/service-directory/PSVC${pad(k, 3)}`,
      name: `Service ${k}`,
      description: k % 2 ? `Runs part ${k}` : null,
      auto_resolve_timeout: k % 3 ? 14400 : null,
      acknowledgement_timeout: 1800,
      created_at: iso(T0 - (400 - k) * DAY),
      updated_at: iso(T0 - (100 - k) * DAY),
      status: k === 11 ? 'disabled' : 'active',
      last_incident_timestamp: iso(T0 + k * DAY),
      alert_creation: 'create_alerts_and_incidents',
      alert_grouping_parameters: { type: k % 2 ? 'intelligent' : null },
      integrations: [ref('generic_events_api_inbound_integration', `PINT${k}`, 'Events API v2', `services/PSVC${pad(k, 3)}/integrations`)],
      escalation_policy: policyRef(k),
      teams: [teamRef(k)],
      incident_urgency_rule: { type: 'use_support_hours', during_support_hours: { type: 'constant', urgency: 'high' }, outside_support_hours: { type: 'constant', urgency: 'low' } },
      support_hours: { type: 'fixed_time_per_day', time_zone: 'Europe/Skopje', start_time: '09:00:00', end_time: '17:00:00', days_of_week: [1, 2, 3, 4, 5] },
      scheduled_actions: [{ type: 'urgency_change', at: { type: 'named_time', name: 'support_hours_start' }, to_urgency: 'high' }],
      auto_pause_notifications_parameters: { enabled: k % 4 === 0, timeout: k % 4 === 0 ? 300 : null },
    }));
    const users = Array.from({ length: 130 }, (_, k) => user(k));
    const teams = Array.from({ length: 6 }, (_, k) => ({ id: `PTEAM${k}`, type: 'team', summary: `Team ${k}`, self: `${ORIGIN}/teams/PTEAM${k}`, html_url: `https://rosetta.pagerduty.com/teams/PTEAM${k}`, name: `Team ${k}`, description: `Team number ${k}`, parent: k > 3 ? ref('team', 'PTEAM0', 'Team 0', 'teams') : null }));
    const policies = Array.from({ length: 8 }, (_, k) => ({
      id: `PEP${k}`,
      type: 'escalation_policy',
      summary: `Policy ${k}`,
      self: `${ORIGIN}/escalation_policies/PEP${k}`,
      html_url: `https://rosetta.pagerduty.com/escalation_policies/PEP${k}`,
      name: `Policy ${k}`,
      description: null,
      on_call_handoff_notifications: 'if_has_services',
      num_loops: k % 3,
      escalation_rules: [
        { id: `PRULE${k}a`, escalation_delay_in_minutes: 30, targets: [ref('schedule', `PSCH${k % 5}`, `Schedule ${k % 5}`, 'schedules')] },
        { id: `PRULE${k}b`, escalation_delay_in_minutes: 15, targets: [userRef(k)] },
      ],
      services: [serviceRef(k), serviceRef(k + 8)],
      teams: [teamRef(k)],
    }));
    const schedules = Array.from({ length: 5 }, (_, k) => ({ id: `PSCH${k}`, type: 'schedule', summary: `Schedule ${k}`, self: `${ORIGIN}/schedules/PSCH${k}`, html_url: `https://rosetta.pagerduty.com/schedules/PSCH${k}`, name: `Schedule ${k}`, time_zone: 'Europe/Skopje', description: `Rotation ${k}`, escalation_policies: [policyRef(k)], users: [userRef(k), userRef(k + 5)], teams: [teamRef(k)] }));
    const now = Date.now();
    const oncalls = [];
    for (let k = 0; k < 8; k += 1) {
      oncalls.push({ escalation_policy: policyRef(k), escalation_level: 1, schedule: ref('schedule', `PSCH${k % 5}`, `Schedule ${k % 5}`, 'schedules'), user: userRef(k), start: iso(now - 2 * DAY), end: iso(now + 5 * DAY) });
      oncalls.push({ escalation_policy: policyRef(k), escalation_level: 2, schedule: null, user: userRef(k), start: null, end: null });
    }
    data = { incidents, log_entries: logEntries, services, users, teams, escalation_policies: policies, schedules, oncalls, priorities };
  };

  function user(k) {
    return {
      id: `PUSR${pad(k, 3)}`,
      type: 'user',
      summary: `User ${k}`,
      self: `${ORIGIN}/users/PUSR${pad(k, 3)}`,
      html_url: `https://rosetta.pagerduty.com/users/PUSR${pad(k, 3)}`,
      name: `User ${k}`,
      email: `user${k}@example.com`,
      time_zone: 'Europe/Skopje',
      color: ['purple', 'green', 'red'][k % 3],
      role: k === 0 ? 'owner' : k < 5 ? 'admin' : k % 10 === 0 ? 'read_only_user' : 'user',
      avatar_url: `https://secure.gravatar.com/avatar/${k}.png`,
      description: null,
      invitation_sent: k % 25 === 24,
      created_via_sso: false,
      job_title: k % 2 ? 'Engineer' : null,
      teams: [teamRef(k)],
      contact_methods: [ref('email_contact_method', `PCM${k}`, 'Default', `users/PUSR${pad(k, 3)}/contact_methods`)],
      notification_rules: [ref('assignment_notification_rule', `PNR${k}`, '0 minutes: channel PCM', `users/PUSR${pad(k, 3)}/notification_rules`)],
    };
  }
  build();

  const page = (name, rows, req) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 25;
    const offset = req.query.has('offset') ? Number(req.query.get('offset')) : 0;
    if (!(Number.isInteger(limit) && limit >= 1 && limit <= 100)) return fail(400, 'Invalid Input Provided', 2001, ['Limit must be between 1 and 100.']);
    if (!(Number.isInteger(offset) && offset >= 0)) return fail(400, 'Invalid Input Provided', 2001, ['Offset must be a non-negative integer.']);
    if (offset + limit > 10000) return fail(400, 'Invalid Input Provided', 2001, ['Offset must be less than 10000.']);
    const out = rows.slice(offset, offset + limit);
    return { json: { [name]: out, limit, offset, more: offset + limit < rows.length, total: req.query.get('total') === 'true' ? rows.length : null } };
  };

  const range = (req, defaultDays) => {
    const since = req.query.get('since');
    const until = req.query.get('until');
    const u = until ? Date.parse(until) : Date.now();
    const s = since ? Date.parse(since) : u - defaultDays * DAY;
    if (Number.isNaN(s) || Number.isNaN(u)) return { error: fail(400, 'Invalid Input Provided', 2001, ['Since or until is not a valid date.']) };
    if (u - s > SIX_MONTHS) return { error: fail(400, 'Invalid Input Provided', 2001, ['The maximum range is 6 months.']) };
    return { s, u };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Token token=${KEY}`) return fail(401, 'Authentication failed', 2006, ['Invalid API key. Please use a valid REST API key.']);
    if (req.headers.accept !== 'application/vnd.pagerduty+json;version=2') return fail(406, 'Not Acceptable', 2001);
    calls += 1;
    if (calls === 5) return fail(429, 'Rate Limit Exceeded', 2020);
    if (req.method !== 'GET') return fail(405, 'Method Not Allowed', 2001);
    if (req.path === '/abilities') return { json: { abilities: ['teams', 'urgencies', 'read_only_users', 'service_support_hours', 'priorities'] } };
    if (req.path === '/incidents') {
      let rows = data.incidents.slice();
      if (req.query.get('date_range') !== 'all') {
        const r = range(req, 30);
        if (r.error) return r.error;
        rows = rows.filter((i) => Date.parse(i.created_at) >= r.s && Date.parse(i.created_at) < r.u);
      }
      const sort = req.query.get('sort_by');
      if (sort && !/^(incident_number|created_at|resolved_at|urgency)(:(asc|desc))?$/.test(sort)) return fail(400, 'Invalid Input Provided', 2001, ['sort_by is not a valid sort field.']);
      const [field, dir] = (sort || 'incident_number:asc').split(':');
      rows.sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0));
      if (dir === 'desc') rows.reverse();
      return page('incidents', rows, req);
    }
    if (req.path === '/log_entries') {
      const r = range(req, 30);
      if (r.error) return r.error;
      // Newest first.
      const rows = data.log_entries.filter((e) => Date.parse(e.created_at) >= r.s && Date.parse(e.created_at) < r.u).sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
      return page('log_entries', rows, req);
    }
    const m = /^\/([a-z_]+)$/.exec(req.path);
    if (m && data[m[1]] && m[1] !== 'incidents' && m[1] !== 'log_entries') return page(m[1], data[m[1]], req);
    return fail(404, 'Not Found', 2100);
  };

  return {
    key: KEY,
    handler,
    reset: build,
    // Five new incidents (two acknowledged, three triggered, with their log
    // entries); the newest old incident resolved (a resolve log entry); one
    // new user; a team renamed.
    advance: () => {
      const now = Date.now();
      const last = data.incidents.find((i) => i.id === 'PINC00399');
      Object.assign(last, { status: 'resolved', resolved_at: iso(now - HOUR), updated_at: iso(now - HOUR), last_status_change_at: iso(now - HOUR), assignments: [], pending_actions: [], alert_counts: { all: last.alert_counts.all, triggered: 0, resolved: last.alert_counts.all } });
      data.log_entries.push(logEntry('RRES00399', 'resolve', now - HOUR, last));
      for (let k = 600; k < 605; k += 1) {
        const inc = incident(k, now - (605 - k) * HOUR, k < 602 ? 'acknowledged' : 'triggered');
        data.incidents.push(inc);
        data.log_entries.push(...logOf(inc, k));
      }
      data.users.push(user(130));
      data.teams[2].name = 'Platform';
      data.teams[2].summary = 'Platform';
    },
  };
};

module.exports = { createPagerDutyApi, ORIGIN };
