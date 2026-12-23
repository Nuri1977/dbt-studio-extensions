'use strict';
// Recorded Datadog API (v1 and v2) for the tests, written by hand from
// Datadog's own API reference (docs.datadoghq.com/api and the OpenAPI
// definitions Datadog publishes with its API clients), in the shape it
// documents. NOT captured from a real organization: every record here is
// sample data made up for the tests.
//
// https://api.<site> (here the EU1 site, datadoghq.eu), signed in with the
// DD-API-KEY and DD-APPLICATION-KEY headers; a wrong or missing key answers
// 403 { errors: ["Forbidden"] }. v1 lists: monitors (page from 0 and
// page_size, at most 1000; a plain array), dashboards (count and start;
// { dashboards }), synthetic tests (page_number from 0 and page_size;
// { tests, total }; tests the key may not see are left out of a page, so a
// page can be short with more after it), SLOs (limit and offset; { data,
// metadata }), hosts (start, count at most 1000, from in seconds, sort_field
// and sort_dir; { host_list, total_matching, total_returned }; an Amazon EC2
// host has aws_id instead of id). v2 lists in JSON:API shape ({ data:
// [{ id, type, attributes, relationships }], meta }): users, roles and teams
// (page[number] from 0 and page[size], at most 100), downtimes (page[offset]
// and page[limit]), incidents (page[offset] and page[size]). Events (GET
// /api/v2/events: filter[from] and filter[to] in milliseconds) and Audit
// Trail events (GET /api/v2/audit/events: filter[from] and filter[to] in ISO
// time, 90 days kept) with sort=timestamp, page[limit] (at most 1000) and an
// opaque page[cursor] from meta.page.after, there only while more follow.
// One 429 on the way, in JSON:API error shape with Datadog's X-RateLimit-*
// headers.

const ORIGIN = 'https://api.datadoghq.eu';
const API_KEY = 'recorded-dd-api-key-0000000000000000';
const APP_KEY = 'recorded-dd-application-key-000000000000000000';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const COUNTS = { monitors: 230, dashboards: 140, tests: 230, slos: 120, downtimes: 35, incidents: 25, users: 260, teams: 12, hosts: 1500 };

const iso = (t) => new Date(t).toISOString();
const pad = (k, n) => String(k).padStart(n, '0');
const forbidden = () => ({ status: 403, json: { errors: ['Forbidden'] } });
const bad = (text) => ({ status: 400, json: { errors: [text] } });
const cursorOf = (offset) => Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
const offsetOf = (cursor) => JSON.parse(Buffer.from(cursor, 'base64url').toString()).o;
const ROLES = [
  { id: 'a1b2c3d4-0000-11ee-8000-000000000001', name: 'Datadog Admin Role' },
  { id: 'a1b2c3d4-0000-11ee-8000-000000000002', name: 'Datadog Standard Role' },
  { id: 'a1b2c3d4-0000-11ee-8000-000000000003', name: 'Datadog Read Only Role' },
];

const createDatadogApi = () => {
  let data;
  let calls = 0;
  // Times are laid out back from when this module was loaded. Events: one
  // every 20 minutes for 20 days, ending 10 days after DAY0 (UTC midnight 20
  // days back), so the counts do not change with the time of day. Audit
  // Trail events: one an hour, the newest 30 minutes before now, 100 days.
  const NOW = Date.now();
  const DAY0 = Math.floor((NOW - 20 * DAY) / DAY) * DAY;

  const userId = (k) => `5f3b${pad(k, 4)}-1d2e-11ee-9a6b-${pad(k, 12)}`;

  const monitor = (k, modified) => ({
    id: 1000000 + k,
    name: `[${['web', 'api', 'db', 'queue'][k % 4]}] ${['High latency', 'Error rate', 'Disk usage', 'Queue depth'][k % 4]} ${k}`,
    type: ['metric alert', 'query alert', 'service check', 'log alert', 'composite'][k % 5],
    query: k % 5 === 4 ? `${1000000 + k - 1} && ${1000000 + k - 2}` : `avg(last_5m):avg:system.cpu.user{service:svc-${k % 7}} > 90`,
    message: `CPU is high on {{host.name}} @slack-ops-${k % 3}`,
    tags: [`team:${['core', 'payments', 'search'][k % 3]}`, `env:${k % 2 ? 'prod' : 'staging'}`],
    options: { thresholds: { critical: 90, warning: 80 }, notify_no_data: k % 3 === 0, renotify_interval: k % 4 ? 0 : 60, include_tags: true, evaluation_delay: 0 },
    multi: k % 2 === 0,
    created: iso(T0 - 100 * DAY + k * HOUR),
    modified: iso(modified),
    deleted: null,
    restricted_roles: k % 10 === 0 ? [ROLES[0].id] : null,
    priority: k % 6 === 0 ? null : 1 + (k % 5),
    overall_state: ['OK', 'Alert', 'Warn', 'No Data', 'OK'][k % 5],
    overall_state_modified: iso(modified),
    draft_status: k % 25 === 0 ? 'draft' : 'published',
    creator: { email: `user${k % 20}@example.com`, handle: `user${k % 20}@example.com`, name: `User ${k % 20}` },
    org_id: 321813,
    matching_downtimes: [],
    state: { groups: {} },
  });

  const dashboard = (k) => ({
    id: `abc-${pad(k, 3)}-xyz`,
    title: `Service overview ${k}`,
    description: k % 3 ? `Golden signals of service ${k}` : null,
    layout_type: k % 4 ? 'ordered' : 'free',
    url: `/dashboard/abc-${pad(k, 3)}-xyz/service-overview-${k}`,
    author_handle: `user${k % 20}@example.com`,
    is_read_only: k % 9 === 0,
    created_at: iso(T0 - 60 * DAY + k * DAY),
    modified_at: iso(T0 + k * HOUR),
    deleted_at: null,
    popularity: k % 6,
  });

  const test = (k) => ({
    public_id: `${['abc', 'def', 'ghi'][k % 3]}-${pad(k, 3)}-${['x1y', 'p2q', 'm3n'][k % 3]}`,
    name: `Check endpoint ${k}`,
    type: k % 4 === 3 ? 'browser' : 'api',
    subtype: k % 4 === 3 ? null : ['http', 'ssl', 'dns'][k % 3],
    status: k % 7 === 0 ? 'paused' : 'live',
    message: 'Endpoint is failing @pagerduty-web',
    monitor_id: 2000000 + k,
    locations: ['aws:eu-central-1', 'aws:eu-west-1'],
    tags: [`env:${k % 2 ? 'prod' : 'staging'}`],
    config: { assertions: [{ operator: 'is', target: 200, type: 'statusCode' }], request: { method: 'GET', url: `https://example.com/health/${k}` } },
    options: { tick_every: 300, min_location_failed: 1, retry: { count: 1, interval: 300 } },
    creator: { email: `user${k % 20}@example.com`, handle: `user${k % 20}@example.com`, name: `User ${k % 20}` },
    // The application key's owner may not see these two.
    restricted: k === 17 || k === 54,
  });

  const slo = (k) => ({
    id: `c3f1e7a2b5d84f2c9e0a1b2c3d${pad(k, 6)}`,
    name: `Availability ${k}`,
    description: k % 2 ? `99.9% of requests of service ${k} succeed` : null,
    type: k % 3 === 0 ? 'monitor' : 'metric',
    timeframe: ['7d', '30d', '90d'][k % 3],
    target_threshold: 99.9,
    warning_threshold: k % 2 ? 99.95 : null,
    thresholds: [{ timeframe: ['7d', '30d', '90d'][k % 3], target: 99.9, target_display: '99.9' }],
    query: k % 3 === 0 ? null : { numerator: `sum:requests.ok{service:svc-${k}}.as_count()`, denominator: `sum:requests.total{service:svc-${k}}.as_count()` },
    monitor_ids: k % 3 === 0 ? [1000000 + k] : [],
    monitor_tags: [],
    groups: [],
    tags: ['team:core'],
    creator: { email: `user${k % 20}@example.com`, handle: `user${k % 20}@example.com`, name: `User ${k % 20}` },
    // Seconds since 1970, as Datadog documents for SLOs.
    created_at: Math.floor((T0 - 30 * DAY + k * HOUR) / 1000),
    modified_at: Math.floor((T0 + k * HOUR) / 1000),
  });

  const downtime = (k, created) => ({
    id: `00e000000-${pad(k, 4)}-11ee-9a00-000000000000`,
    type: 'downtime',
    attributes: {
      canceled: k % 9 === 0 ? iso(created + DAY) : null,
      created: iso(created),
      modified: iso(created + HOUR),
      display_timezone: 'Europe/Skopje',
      message: `Maintenance window ${k}`,
      monitor_identifier: k % 2 ? { monitor_id: 1000000 + k } : { monitor_tags: ['team:core'] },
      mute_first_recovery_notification: false,
      notify_end_states: ['alert', 'no data', 'warn'],
      notify_end_types: ['canceled', 'expired'],
      schedule: k % 3 ? { start: iso(created + DAY), end: iso(created + DAY + 2 * HOUR) } : { current_downtime: { start: iso(created + DAY), end: iso(created + DAY + HOUR) }, recurrences: [{ duration: '1h', rrule: 'FREQ=WEEKLY;BYDAY=SA', start: '2025-01-04T02:00' }], timezone: 'Europe/Skopje' },
      scope: k % 2 ? 'env:prod' : 'env:staging AND service:web',
      status: k % 9 === 0 ? 'canceled' : ['scheduled', 'active', 'ended'][k % 3],
    },
    relationships: { created_by: { data: { id: userId(k % 20), type: 'users' } }, monitor: { data: k % 2 ? { id: String(1000000 + k), type: 'monitors' } : null } },
  });

  const incident = (k, created) => ({
    id: `00000000-0000-4000-8000-${pad(k, 12)}`,
    type: 'incidents',
    attributes: {
      public_id: 1 + k,
      title: `Checkout errors ${k}`,
      state: k % 4 === 0 ? 'active' : k % 4 === 1 ? 'stable' : 'resolved',
      severity: `SEV-${1 + (k % 4)}`,
      visibility: 'organization',
      is_test: k === 3,
      customer_impacted: k % 2 === 0,
      customer_impact_scope: k % 2 === 0 ? 'Some checkouts failed' : null,
      customer_impact_start: k % 2 === 0 ? iso(created) : null,
      customer_impact_end: k % 2 === 0 && k % 4 ? iso(created + HOUR) : null,
      customer_impact_duration: k % 2 === 0 && k % 4 ? 3600 : 0,
      time_to_detect: 120,
      time_to_internal_response: 300,
      time_to_repair: k % 4 ? 3600 : 0,
      time_to_resolve: k % 4 > 1 ? 7200 : 0,
      created: iso(created),
      declared: iso(created + MINUTE),
      detected: iso(created - 2 * MINUTE),
      resolved: k % 4 > 1 ? iso(created + 2 * HOUR) : null,
      archived: null,
      modified: iso(created + 2 * HOUR),
      fields: { severity: { type: 'dropdown', value: `SEV-${1 + (k % 4)}` }, state: { type: 'dropdown', value: 'resolved' }, teams: { type: 'autocomplete', value: ['payments'] } },
      incident_type_uuid: '00000000-0000-0000-0000-000000000001',
      notification_handles: [{ display_name: 'Ops', handle: '@slack-ops' }],
    },
    relationships: {
      commander_user: { data: { id: userId(k % 20), type: 'users' } },
      created_by_user: { data: { id: userId((k + 1) % 20), type: 'users' } },
      last_modified_by_user: { data: { id: userId(k % 20), type: 'users' } },
    },
  });

  const user = (k, modified, status = 'Active') => ({
    id: userId(k),
    type: 'users',
    attributes: {
      uuid: userId(k),
      name: k === 7 ? '' : `User ${k}`,
      email: `user${k}@example.com`,
      handle: `user${k}@example.com`,
      title: k % 3 ? 'Engineer' : null,
      status,
      disabled: status === 'Disabled',
      verified: status !== 'Pending',
      service_account: k % 50 === 0,
      mfa_enabled: k % 2 === 0,
      icon: `https://secure.gravatar.com/avatar/${pad(k, 32)}`,
      created_at: iso(T0 - 300 * DAY + k * HOUR),
      modified_at: iso(modified),
      last_login_time: status === 'Active' ? iso(modified - DAY) : null,
    },
    relationships: { roles: { data: [{ id: ROLES[k % 3].id, type: 'roles' }] }, org: { data: { id: 'org-321813', type: 'orgs' } } },
  });

  const team = (k) => ({
    id: `7c2e${pad(k, 4)}-aaaa-11ee-b000-${pad(k, 12)}`,
    type: 'team',
    attributes: {
      name: `Team ${k}`,
      handle: `team-${k}`,
      summary: `Owns service ${k}`,
      description: `## Team ${k}\nOwns service ${k}.`,
      user_count: 3 + k,
      link_count: k % 3,
      is_managed: k === 0,
      is_open_membership: k % 2 === 0,
      avatar: null,
      banner: k % 5,
      created_at: iso(T0 - 50 * DAY + k * DAY),
      modified_at: iso(T0 + k * DAY),
    },
    relationships: { team_links: { links: { related: `/api/v2/team/${k}/links` } } },
  });

  const host = (k, reported) => {
    const ec2 = k % 10 === 0;
    return {
      ...(ec2 ? { aws_id: `i-0${pad(k, 16)}` } : { id: 3000000000 + k }),
      name: `host-${pad(k, 4)}`,
      host_name: `host-${pad(k, 4)}`,
      aliases: ec2 ? [`i-0${pad(k, 16)}`, `ip-10-0-${k % 250}-1.eu-central-1.compute.internal`] : [`host-${pad(k, 4)}`],
      apps: ['agent', 'ntp', k % 3 ? 'postgres' : 'nginx'],
      aws_name: ec2 ? `web-${k}` : null,
      sources: ec2 ? ['aws', 'agent'] : ['agent'],
      up: k % 13 !== 0,
      is_muted: k % 17 === 0,
      mute_timeout: k % 17 === 0 ? Math.floor((T0 + 400 * DAY) / 1000) : null,
      last_reported_time: Math.floor(reported / 1000),
      meta: { agent_version: '7.60.0', platform: 'linux', machine: 'x86_64', processor: 'Intel(R) Xeon(R) Platinum 8259CL CPU @ 2.50GHz', cpuCores: 2 + (k % 4), gohai: '{}', socket_fqdn: `host-${pad(k, 4)}` },
      metrics: { cpu: (k % 100) / 2, iowait: 0.1, load: 0.4 },
      tags_by_source: { Datadog: ['host:host'], ...(ec2 ? { 'Amazon Web Services': ['region:eu-central-1'] } : {}) },
    };
  };

  const event = (k, at) => ({
    id: `AwAAAZ${pad(k, 12)}`,
    type: 'event',
    attributes: {
      timestamp: iso(at),
      message: `%%% \nMonitor triggered on host-${pad(k % 1500, 4)} %%%`,
      host: `host-${pad(k % 1500, 4)}`,
      service: `svc-${k % 7}`,
      status: ['error', 'warning', 'ok', 'info'][k % 4],
      tags: [`service:svc-${k % 7}`, 'source:alert', `monitor:${1000000 + (k % 230)}`],
      attributes: {
        aggregation_key: `agg-${k % 50}`,
        evt: { id: String(7000000000000000000n + BigInt(k)), name: `[Triggered] Monitor ${k % 230}`, source_id: 36, type: 'query_alert_monitor' },
        title: `[Triggered] High latency ${k % 230}`,
        status: ['error', 'warning', 'ok', 'info'][k % 4],
        priority: k % 4 === 3 ? 'low' : 'normal',
        source_type_name: 'Monitor Alert',
        sourcecategory: 'monitor_alert',
        monitor_id: 1000000 + (k % 230),
        monitor: { id: 1000000 + (k % 230), name: `High latency ${k % 230}`, type: 'query alert' },
        timestamp: at,
        hostname: `host-${pad(k % 1500, 4)}`,
        service: `svc-${k % 7}`,
      },
    },
  });

  const auditEvent = (k, at) => ({
    id: `AQAAAY${pad(k, 14)}`,
    type: 'audit',
    attributes: {
      timestamp: iso(at),
      service: k % 3 ? 'dashboard' : 'monitor',
      message: k % 3 ? `user${k % 20}@example.com modified dashboard` : `user${k % 20}@example.com created monitor`,
      tags: ['source:audit'],
      attributes: {
        evt: { name: k % 3 ? 'Dashboard' : 'Monitor' },
        action: k % 3 ? 'modified' : 'created',
        asset: { type: k % 3 ? 'dashboard' : 'monitor', id: k % 3 ? `abc-${pad(k % 140, 3)}-xyz` : String(1000000 + (k % 230)), name: k % 3 ? `Service overview ${k % 140}` : `High latency ${k % 230}` },
        usr: { id: userId(k % 20), email: `user${k % 20}@example.com`, name: `User ${k % 20}` },
        network: { client: { ip: `198.51.100.${k % 250}` } },
        status: 'info',
      },
    },
  });

  const build = () => {
    data = {
      monitors: Array.from({ length: COUNTS.monitors }, (_, k) => monitor(k, T0 + k * HOUR)),
      dashboards: Array.from({ length: COUNTS.dashboards }, (_, k) => dashboard(k)),
      tests: Array.from({ length: COUNTS.tests }, (_, k) => test(k)),
      slos: Array.from({ length: COUNTS.slos }, (_, k) => slo(k)),
      downtimes: Array.from({ length: COUNTS.downtimes }, (_, k) => downtime(k, T0 + k * DAY)),
      incidents: Array.from({ length: COUNTS.incidents }, (_, k) => incident(k, T0 + k * 3 * DAY)),
      users: Array.from({ length: COUNTS.users }, (_, k) => user(k, T0 + k * HOUR, k % 40 === 0 ? 'Disabled' : k % 31 === 0 ? 'Pending' : 'Active')),
      roles: ROLES.map((r, k) => ({ id: r.id, type: 'roles', attributes: { name: r.name, user_count: [87, 87, 86][k], created_at: iso(T0 - 400 * DAY), modified_at: iso(T0 - 400 * DAY) }, relationships: { permissions: { data: Array.from({ length: 3 - k }, (_, j) => ({ id: `perm-${k}-${j}`, type: 'permissions' })) } } })),
      teams: Array.from({ length: COUNTS.teams }, (_, k) => team(k)),
      // 20 hosts last reported more than a week ago.
      hosts: Array.from({ length: COUNTS.hosts }, (_, k) => host(k, k >= COUNTS.hosts - 20 ? NOW - 10 * DAY : NOW - (k % 60) * MINUTE)),
      events: Array.from({ length: 20 * 72 }, (_, k) => event(k, DAY0 - 10 * DAY + k * 20 * MINUTE)),
      audit: Array.from({ length: 100 * 24 }, (_, k) => auditEvent(k, NOW - ((100 * 24 - 1 - k) * 60 + 30) * MINUTE)),
    };
  };
  build();

  const jsonapiPage = (rows, offset, size, extra = {}) => ({ json: { data: rows.slice(offset, offset + size), meta: { page: { total_count: rows.length, total_filtered_count: rows.length }, ...extra } } });

  const intParam = (req, name, def, max) => {
    if (!req.query.has(name)) return def;
    const v = Number(req.query.get(name));
    if (!Number.isInteger(v) || v < 0) return null;
    return max ? Math.min(v, max) : v;
  };

  // A page of a search (events or Audit Trail events), oldest first with
  // sort=timestamp.
  const search = (req, rows, parseTime) => {
    const from = req.query.has('filter[from]') ? parseTime(req.query.get('filter[from]')) : Date.now() - 15 * MINUTE;
    const to = req.query.has('filter[to]') ? parseTime(req.query.get('filter[to]')) : Date.now();
    if (Number.isNaN(from) || Number.isNaN(to)) return bad('Invalid filter[from] or filter[to]');
    const limit = intParam(req, 'page[limit]', 10, null);
    if (!limit || limit > 1000) return bad('page[limit] must be between 1 and 1000');
    let found = rows.filter((e) => Date.parse(e.attributes.timestamp) >= from && Date.parse(e.attributes.timestamp) < to);
    if (req.query.get('filter[query]') && !['*', ''].includes(req.query.get('filter[query]'))) {
      const q = req.query.get('filter[query]');
      found = found.filter((e) => e.attributes.tags.includes(q));
    }
    if (req.query.get('sort') !== 'timestamp') found = found.slice().reverse();
    const offset = req.query.get('page[cursor]') ? offsetOf(req.query.get('page[cursor]')) : 0;
    const page = found.slice(offset, offset + limit);
    const more = offset + limit < found.length;
    return {
      json: {
        data: page,
        meta: { elapsed: 12, request_id: `req-${offset}`, status: 'done', ...(more ? { page: { after: cursorOf(offset + limit) } } : {}) },
        links: more ? { next: `${ORIGIN}${req.path}?page[cursor]=${cursorOf(offset + limit)}` } : {},
      },
    };
  };

  const handler = (req) => {
    if (req.headers['dd-api-key'] !== API_KEY || req.headers['dd-application-key'] !== APP_KEY) return forbidden();
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'x-ratelimit-limit': '100', 'x-ratelimit-period': '10', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' }, json: { errors: [{ status: '429', title: 'Too many requests', detail: 'Rate limit exceeded' }] } };
    if (req.method !== 'GET') return { status: 405, json: { errors: ['Method Not Allowed'] } };
    const p = req.path;
    if (p === '/api/v2/current_user') return { json: { data: { ...data.users[1], attributes: { ...data.users[1].attributes, email: 'reader@example.com', service_account: true } }, included: [] } };
    if (p === '/api/v1/monitor') {
      if (!req.query.has('page')) return { json: data.monitors };
      const page = intParam(req, 'page', 0);
      const size = intParam(req, 'page_size', 100, 1000);
      if (page === null || !size) return bad('Invalid page or page_size');
      return { json: data.monitors.slice(page * size, (page + 1) * size) };
    }
    if (p === '/api/v1/dashboard') {
      const start = intParam(req, 'start', 0);
      const count = intParam(req, 'count', 100);
      if (start === null || !count) return bad('Invalid start or count');
      return { json: { dashboards: data.dashboards.slice(start, start + count) } };
    }
    if (p === '/api/v1/synthetics/tests') {
      if (!req.query.has('page_number')) return { json: { tests: data.tests.filter((t) => !t.restricted).map(({ restricted, ...t }) => t), total: data.tests.length } };
      const page = intParam(req, 'page_number', 0);
      const size = intParam(req, 'page_size', 100);
      if (page === null || !size) return bad('Invalid page_number or page_size');
      // Access filtering after paging: a page may be short with more after it.
      const tests = data.tests.slice(page * size, (page + 1) * size).filter((t) => !t.restricted).map(({ restricted, ...t }) => t);
      return { json: { tests, total: data.tests.length } };
    }
    if (p === '/api/v1/slo') {
      const offset = intParam(req, 'offset', 0);
      const limit = intParam(req, 'limit', 1000);
      if (offset === null || !limit) return bad('Invalid offset or limit');
      return { json: { data: data.slos.slice(offset, offset + limit), errors: null, metadata: { page: { total_count: data.slos.length, total_filtered_count: data.slos.length } } } };
    }
    if (p === '/api/v1/hosts') {
      const start = intParam(req, 'start', 0);
      const count = intParam(req, 'count', 100, 1000);
      const from = req.query.has('from') ? Number(req.query.get('from')) : Math.floor((Date.now() - 3 * HOUR) / 1000);
      if (start === null || !count || !Number.isFinite(from)) return bad('Invalid start, count or from');
      let rows = data.hosts.filter((h) => h.last_reported_time >= from);
      if (req.query.get('sort_field') === 'name') rows = rows.slice().sort((a, b) => a.name.localeCompare(b.name));
      else rows = rows.slice().sort((a, b) => b.metrics.cpu - a.metrics.cpu);
      if (req.query.get('sort_dir') === 'desc') rows.reverse();
      const withMeta = req.query.get('include_hosts_metadata') === 'true';
      const page = rows.slice(start, start + count).map((h) => (withMeta ? h : { ...h, meta: {} }));
      return { json: { host_list: page, total_matching: rows.length, total_returned: page.length } };
    }
    if (p === '/api/v2/downtime') {
      const offset = intParam(req, 'page[offset]', 0);
      const limit = intParam(req, 'page[limit]', 30);
      if (offset === null || !limit) return bad('Invalid page[offset] or page[limit]');
      return jsonapiPage(data.downtimes, offset, limit);
    }
    if (p === '/api/v2/incidents') {
      const offset = intParam(req, 'page[offset]', 0);
      const size = intParam(req, 'page[size]', 10);
      if (offset === null || !size || size > 100) return bad('page[size] must be between 1 and 100');
      const out = jsonapiPage(data.incidents, offset, size);
      out.json.meta = { pagination: { offset, size, next_offset: offset + size } };
      return out;
    }
    const numbered = { '/api/v2/users': 'users', '/api/v2/roles': 'roles', '/api/v2/team': 'teams' }[p];
    if (numbered) {
      const number = intParam(req, 'page[number]', 0);
      const size = intParam(req, 'page[size]', 10);
      if (number === null || !size || size > 100) return bad('page[size] must be between 1 and 100');
      return jsonapiPage(data[numbered], number * size, size);
    }
    if (p === '/api/v2/events') return search(req, data.events, (v) => (/^\d+$/.test(v) ? Number(v) : NaN));
    if (p === '/api/v2/audit/events') {
      const from = req.query.get('filter[from]');
      if (from && Date.parse(from) < Date.now() - 90 * DAY) return bad('filter[from] is older than the retention of Audit Trail events (90 days)');
      return search(req, data.audit, (v) => Date.parse(v));
    }
    return { status: 404, json: { errors: ['Not found'] } };
  };

  return {
    apiKey: API_KEY,
    appKey: APP_KEY,
    origin: ORIGIN,
    handler,
    data: () => data,
    // A new monitor, downtime, incident, user (and one disabled), host; six
    // new events and four new Audit Trail events.
    advance: () => {
      const now = Date.now();
      data.monitors.push(monitor(COUNTS.monitors, now - HOUR));
      data.downtimes.push(downtime(COUNTS.downtimes, now - HOUR));
      data.incidents.push(incident(COUNTS.incidents, now - 3 * HOUR));
      data.users.push(user(COUNTS.users, now - HOUR, 'Pending'));
      const u = data.users[10];
      u.attributes = { ...u.attributes, status: 'Disabled', disabled: true, modified_at: iso(now - 10 * MINUTE) };
      data.hosts.push(host(COUNTS.hosts, now - 5 * MINUTE));
      for (let k = 0; k < 6; k += 1) data.events.push(event(20 * 72 + k, now - (6 - k) * 5 * MINUTE));
      for (let k = 0; k < 4; k += 1) data.audit.push(auditEvent(100 * 24 + k, now - (4 - k) * 5 * MINUTE));
    },
  };
};

module.exports = { createDatadogApi, ORIGIN };
