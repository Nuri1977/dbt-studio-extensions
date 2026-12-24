'use strict';
// Recorded Statuspage manage API (v1) for the tests, written by hand from
// Atlassian's own Statuspage API reference (developer.statuspage.io) and its
// note on pagination, in the shape they document. NOT captured from a real
// organization: every record here is sample data made up for the tests.
//
// https://api.statuspage.io/v1, signed in with "Authorization: OAuth <key>";
// a wrong or missing key answers 401 { message }. Every list is a plain JSON
// array. GET /pages comes whole. Components, component groups, metrics,
// incident templates, page access users and groups take page (from 1) and
// per_page (100 by default, at most 100), and answer a Link header to the
// next page while more follow; a page past the end is an empty array.
// Incidents take page (from 1) and limit (100 by default, at most 100), have
// no time filter, come newest first, and carry their incident_updates.
// Subscribers take page (from 0: "the first page is page 0"), limit (at most
// 100), state (active by default; unconfirmed, quarantined or all),
// sort_field and sort_direction. Bad paging answers 400 { error }. The rate
// limit (one request a second) answers 420 once and 429 once on the way.

const ORIGIN = 'https://api.statuspage.io';
const API_KEY = 'recorded-statuspage-key-0c1d2e3f4a5b6c7d8e9f';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PAGE_IDS = ['kctbh9vrtdwd', 'p2fz8x1mq0ra', 'old0legacy01'];

const iso = (t) => new Date(t).toISOString();
const pad = (k, n) => String(k).padStart(n, '0');
const id = (prefix, k) => `${prefix}${pad(k, 12 - prefix.length)}`;

const createStatuspageApi = () => {
  let data;
  let calls = 0;
  // Times are laid out from DAY0, the UTC midnight 220 days before this
  // module was loaded.
  const NOW = Date.now();
  const DAY0 = Math.floor((NOW - 220 * DAY) / DAY) * DAY;

  const page = (p) => ({
    id: PAGE_IDS[p],
    created_at: iso(DAY0 - 400 * DAY + p * DAY),
    updated_at: iso(DAY0 + p * DAY),
    name: ['Rosetta Status', 'Rosetta Partners', 'Legacy Status'][p],
    page_description: p === 1 ? 'Status for partners only' : null,
    headline: p === 0 ? 'All about our uptime' : null,
    branding: p === 0 ? 'premium' : 'basic',
    subdomain: ['rosetta', 'rosetta-partners', 'rosetta-legacy'][p],
    domain: p === 0 ? 'status.example.com' : null,
    url: p === 0 ? 'https://example.com' : null,
    support_url: p === 0 ? 'https://example.com/support' : null,
    hidden_from_search: p !== 0,
    allow_page_subscribers: true,
    allow_incident_subscribers: true,
    allow_email_subscribers: true,
    allow_sms_subscribers: p === 0,
    allow_rss_atom_feeds: true,
    allow_webhook_subscribers: p === 0,
    notifications_from_email: 'noreply@example.com',
    notifications_email_footer: 'You are receiving this because you subscribed.',
    activity_score: [42.5, 3, 0][p],
    twitter_username: p === 0 ? 'rosettastatus' : null,
    viewers_must_be_team_members: p === 1,
    ip_restrictions: null,
    city: 'Skopje',
    state: null,
    country: 'North Macedonia',
    time_zone: 'Europe/Skopje',
    css_body_background_color: '#ffffff',
    css_font_color: '#333333',
  });

  const component = (p, k, at) => {
    const isGroup = p === 0 && k < 4;
    return {
      id: id(`c${p}`, k),
      page_id: PAGE_IDS[p],
      group_id: isGroup || k % 3 === 0 ? null : id(`g${p}`, k % (p === 0 ? 4 : 1)),
      created_at: iso(DAY0 - 100 * DAY + k * HOUR),
      updated_at: iso(at),
      group: isGroup,
      name: isGroup ? `Region ${k}` : `Service ${p}-${k}`,
      description: k % 2 ? `Component ${k}` : null,
      position: k + 1,
      status: k % 25 === 7 ? 'degraded_performance' : 'operational',
      showcase: k % 4 !== 1,
      only_show_if_degraded: k % 10 === 9,
      automation_email: `component+${p}-${k}@notifications.statuspage.io`,
      start_date: iso(DAY0 - 100 * DAY + k * DAY).slice(0, 10),
    };
  };

  const group = (p, k) => ({
    id: id(`g${p}`, k),
    page_id: PAGE_IDS[p],
    name: p === 0 ? `Region ${k}` : 'Partner API',
    description: null,
    components: Array.from({ length: 3 }, (_, j) => id(`c${p}`, 4 + k * 3 + j)),
    position: k + 1,
    created_at: iso(DAY0 - 100 * DAY + k * DAY),
    updated_at: iso(DAY0 + k * DAY),
  });

  // Incident k of page p has 1 to 3 updates, 30 minutes apart; the incident
  // was last changed 5 minutes after its last update.
  const update = (p, k, j, at, status) => ({
    id: id(`u${p}${pad(k, 3)}`, j),
    incident_id: id(`i${p}`, k),
    affected_components: j === 0 ? [{ code: id(`c${p}`, 5 + (k % 20)), name: `Service ${p}-${5 + (k % 20)}`, old_status: 'operational', new_status: 'partial_outage' }] : null,
    body: `Update ${j + 1} on incident ${k}`,
    created_at: iso(at),
    custom_tweet: null,
    deliver_notifications: j !== 1,
    display_at: iso(at),
    status,
    tweet_id: null,
    twitter_updated_at: null,
    updated_at: iso(at),
    wants_twitter_update: false,
  });

  const incident = (p, k, created, n) => {
    const scheduled = k % 10 === 4;
    const statuses = scheduled ? ['scheduled', 'in_progress', 'completed'] : ['investigating', 'monitoring', 'resolved'];
    const updates = Array.from({ length: n }, (_, j) => update(p, k, j, created + j * 30 * MINUTE, j === n - 1 && n >= 3 ? statuses[2] : statuses[Math.min(j, 1)]));
    const last = created + (n - 1) * 30 * MINUTE;
    const status = updates[n - 1].status;
    return {
      id: id(`i${p}`, k),
      components: [component(p, 5 + (k % 20), DAY0)],
      created_at: iso(created),
      impact: scheduled ? 'maintenance' : ['minor', 'major', 'critical', 'none'][k % 4],
      impact_override: null,
      incident_updates: updates.slice().reverse(),
      metadata: k % 7 === 0 ? { jira: { issue_id: `OPS-${k}` } } : {},
      monitoring_at: n >= 2 ? iso(created + 30 * MINUTE) : null,
      name: scheduled ? `Database maintenance ${k}` : `Elevated errors ${p}-${k}`,
      page_id: PAGE_IDS[p],
      postmortem_body: k % 11 === 0 ? `Root cause of incident ${k}` : null,
      postmortem_body_last_updated_at: k % 11 === 0 ? iso(last) : null,
      postmortem_ignored: k % 11 !== 0,
      postmortem_notified_subscribers: false,
      postmortem_notified_twitter: false,
      postmortem_published_at: k % 11 === 0 ? iso(last) : null,
      resolved_at: ['resolved', 'completed'].includes(status) ? iso(last) : null,
      scheduled_auto_completed: scheduled,
      scheduled_auto_in_progress: scheduled,
      scheduled_for: scheduled ? iso(created + HOUR) : null,
      scheduled_remind_prior: scheduled,
      scheduled_reminded_at: null,
      scheduled_until: scheduled ? iso(created + 3 * HOUR) : null,
      shortlink: `https://stspg.io/${pad(k, 5)}`,
      status,
      updated_at: iso(last + 5 * MINUTE),
      reminder_intervals: scheduled ? '[3, 6, 12, 24]' : null,
    };
  };

  const subscriber = (p, k, state = 'active') => {
    const mode = ['email', 'email', 'sms', 'webhook', 'slack'][k % 5];
    return {
      id: id(`s${p}`, k),
      skip_confirmation_notification: false,
      mode,
      email: mode === 'email' || mode === 'webhook' ? `subscriber${k}@example.com` : null,
      endpoint: mode === 'webhook' ? `https://hooks.example.com/status/${k}` : null,
      phone_number: mode === 'sms' ? `+3897000${pad(k, 4)}` : null,
      phone_country: mode === 'sms' ? 'MK' : null,
      display_phone_number: mode === 'sms' ? `+389 70 00${pad(k, 4)}` : null,
      obfuscated_channel_name: mode === 'slack' ? `#s***${k % 10}` : null,
      workspace_name: mode === 'slack' ? 'Example workspace' : null,
      quarantined_at: state === 'quarantined' ? iso(DAY0 + k * HOUR) : null,
      purge_at: state === 'quarantined' ? iso(DAY0 + 30 * DAY + k * HOUR) : null,
      components: k % 4 === 0 ? [id(`c${p}`, 5)] : [],
      page_access_user_id: p === 1 ? id('a1', k) : null,
      created_at: iso(DAY0 + k * 3 * HOUR),
      state,
    };
  };

  const metric = (p, k) => ({
    id: id(`m${p}`, k),
    metrics_provider_id: id('mp', p),
    metric_identifier: `api.latency.p${[50, 90, 95, 99, 999][k]}`,
    name: `API latency p${[50, 90, 95, 99, 99.9][k]}`,
    display: k !== 4,
    tooltip_description: k % 2 ? 'Measured at the load balancer' : null,
    backfilled: k < 3,
    y_axis_min: 0,
    y_axis_max: k === 0 ? 500 : null,
    y_axis_hidden: false,
    suffix: 'ms',
    decimal_places: k % 3,
    most_recent_data_at: iso(NOW - (k + 1) * MINUTE),
    created_at: iso(DAY0 - 50 * DAY + k * DAY),
    updated_at: iso(DAY0 + k * DAY),
    last_fetched_at: iso(NOW - MINUTE),
    backfill_percentage: k < 3 ? 100 : 0,
    reference_name: k === 0 ? 'Latency p50' : null,
  });

  const template = (p, k) => ({
    id: id(`t${p}`, k),
    components: k % 2 ? [component(p, 5 + k, DAY0)] : [],
    name: `Template ${k}`,
    title: `We are looking into ${['errors', 'latency', 'an outage', 'maintenance'][k % 4]}`,
    body: 'We are investigating and will post an update soon.',
    group_id: null,
    update_status: ['investigating', 'identified', 'monitoring', 'resolved'][k % 4],
    should_tweet: false,
    should_send_notifications: k % 3 !== 2,
  });

  const accessUser = (p, k) => ({
    id: id(`a${p}`, k),
    page_id: PAGE_IDS[p],
    email: `partner${k}@example.org`,
    external_login: k % 9 === 0 ? `sso|${k}` : null,
    page_access_group_id: id(`pg${p}`, k % 3),
    page_access_group_ids: [id(`pg${p}`, k % 3)],
    created_at: iso(DAY0 + k * HOUR),
    updated_at: iso(DAY0 + k * HOUR + MINUTE),
  });
  const accessGroup = (p, k) => ({ id: id(`pg${p}`, k), page_id: PAGE_IDS[p], name: `Partner tier ${k + 1}`, page_access_user_ids: [], external_identifier: k === 0 ? 'okta-partners' : null, metric_ids: [], component_ids: [id(`c${p}`, k)], created_at: iso(DAY0 + k * DAY), updated_at: iso(DAY0 + k * DAY) });

  const build = () => {
    const counts = { components: [130, 12, 6], groups: [4, 1, 0], incidents: [230, 15, 4], subscribers: [250, 20, 3], quarantined: [10, 0, 0], unconfirmed: [0, 3, 0], metrics: [5, 0, 0], templates: [8, 2, 0], accessUsers: [0, 140, 0], accessGroups: [0, 3, 0] };
    data = PAGE_IDS.map((_, p) => ({
      page: page(p),
      components: Array.from({ length: counts.components[p] }, (_, k) => component(p, k, DAY0 + k * HOUR)),
      groups: Array.from({ length: counts.groups[p] }, (_, k) => group(p, k)),
      // One incident every 20 hours (page 1's 7 hours later), newest first.
      incidents: Array.from({ length: counts.incidents[p] }, (_, k) => incident(p, k, DAY0 + k * 20 * HOUR + p * 7 * HOUR, 1 + (k % 3))).reverse(),
      subscribers: [
        ...Array.from({ length: counts.subscribers[p] }, (_, k) => subscriber(p, k)),
        ...Array.from({ length: counts.quarantined[p] }, (_, k) => subscriber(p, 900 + k, 'quarantined')),
        ...Array.from({ length: counts.unconfirmed[p] }, (_, k) => subscriber(p, 950 + k, 'unconfirmed')),
      ],
      metrics: Array.from({ length: counts.metrics[p] }, (_, k) => metric(p, k)),
      templates: Array.from({ length: counts.templates[p] }, (_, k) => template(p, k)),
      accessUsers: Array.from({ length: counts.accessUsers[p] }, (_, k) => accessUser(p, k)),
      accessGroups: Array.from({ length: counts.accessGroups[p] }, (_, k) => accessGroup(p, k)),
    }));
  };
  build();

  const bad = (error) => ({ status: 400, json: { error } });
  const intParam = (req, name, def) => {
    if (!req.query.has(name)) return def;
    const v = Number(req.query.get(name));
    return Number.isInteger(v) ? v : null;
  };

  // page (from 1) and per_page (at most 100), with a Link header while more
  // follow.
  const perPage = (req, rows) => {
    const n = intParam(req, 'page', 1);
    const size = intParam(req, 'per_page', 100);
    if (n === null || n < 1) return bad('page must be a positive integer');
    if (size === null || size < 1 || size > 100) return bad('per_page must be between 1 and 100');
    const out = rows.slice((n - 1) * size, n * size);
    const more = n * size < rows.length;
    return { json: out, headers: more ? { link: `<${ORIGIN}${req.path}?page=${n + 1}&per_page=${size}>; rel="next"` } : {} };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `OAuth ${API_KEY}`) return { status: 401, json: { message: 'Could not authenticate' } };
    calls += 1;
    if (calls === 4) return { status: 420, json: { error: 'Rate limited' } };
    if (calls === 9) return { status: 429, json: { error: 'Rate limit exceeded' } };
    if (req.method !== 'GET') return { status: 405, json: { error: 'Method not allowed' } };
    const p = req.path;
    if (p === '/v1/pages') return { json: data.map((d) => d.page) };
    const m = /^\/v1\/pages\/([^/]+)\/([a-z_-]+)$/.exec(p);
    const d = m && data.find((x) => x.page.id === m[1]);
    if (!m || !d) return { status: 404, json: { message: 'Not found' } };
    switch (m[2]) {
      case 'components':
        return perPage(req, d.components);
      case 'component-groups':
        return perPage(req, d.groups);
      case 'metrics':
        return perPage(req, d.metrics);
      case 'incident_templates':
        return perPage(req, d.templates);
      case 'page_access_users':
        return perPage(req, d.accessUsers);
      case 'page_access_groups':
        return perPage(req, d.accessGroups);
      case 'incidents': {
        const n = intParam(req, 'page', 1);
        const limit = intParam(req, 'limit', 100);
        if (n === null || n < 1) return bad('page must be a positive integer');
        if (limit === null || limit < 1 || limit > 100) return bad('limit must be between 1 and 100');
        return { json: d.incidents.slice((n - 1) * limit, n * limit) };
      }
      case 'subscribers': {
        const n = intParam(req, 'page', 0);
        const limit = intParam(req, 'limit', 100);
        if (n === null || n < 0) return bad('page must be zero or more');
        if (limit === null || limit < 1 || limit > 100) return bad('limit must be between 1 and 100');
        const state = req.query.get('state') || 'active';
        if (!['active', 'unconfirmed', 'quarantined', 'all'].includes(state)) return bad(['state is not valid']);
        let rows = state === 'all' ? d.subscribers : d.subscribers.filter((s) => s.state === state);
        const field = req.query.get('sort_field') || 'primary';
        if (field === 'created_at') rows = rows.slice().sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
        if (req.query.get('sort_direction') === 'desc') rows = rows.slice().reverse();
        // The first page is page 0; this skips page * limit subscribers.
        return { json: rows.slice(n * limit, (n + 1) * limit).map(({ state: _s, ...s }) => s) };
      }
      default:
        return { status: 404, json: { message: 'Not found' } };
    }
  };

  return {
    apiKey: API_KEY,
    origin: ORIGIN,
    pageIds: PAGE_IDS,
    handler,
    data: () => data,
    // A new incident on the first page, and a new update on one of its
    // older incidents; a component that went degraded and a new one; two
    // new subscribers.
    advance: () => {
      const now = Date.now();
      const d = data[0];
      const fresh = incident(0, 230, now - 40 * MINUTE, 1);
      d.incidents.unshift(fresh);
      const old = d.incidents.find((i) => i.id === id('i0', 5));
      const extra = update(0, 5, 9, now - 20 * MINUTE, 'postmortem');
      old.incident_updates.unshift(extra);
      old.status = 'postmortem';
      old.updated_at = iso(now - 19 * MINUTE);
      d.components[10] = { ...d.components[10], status: 'partial_outage', updated_at: iso(now - 5 * MINUTE) };
      d.components.push(component(0, 130, now - 10 * MINUTE));
      d.subscribers.push(subscriber(0, 260), subscriber(0, 261));
    },
  };
};

module.exports = { createStatuspageApi, ORIGIN };
