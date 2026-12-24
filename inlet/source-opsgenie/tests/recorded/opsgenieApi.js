'use strict';
// Recorded Opsgenie REST API for the tests, written by hand from Opsgenie's
// own API reference (docs.opsgenie.com: Alert, Incident, User, Team,
// Schedule, Escalation, Service, Integration, Heartbeat and Account APIs,
// and the Response, Pagination and Rate Limiting pages), in the shape it
// documents. NOT captured from a real account: every record here is sample
// data made up for the tests.
//
// https://api.eu.opsgenie.com (the EU region; the US region is
// api.opsgenie.com), signed in with "Authorization: GenieKey <key>"; a wrong
// or missing key answers 401. Answers are { data, took, requestId }, and
// paged lists add paging: { next, first, last } (links there only when they
// apply). Alerts (GET /v2/alerts) and incidents (GET /v1/incidents): offset
// and limit (at most 100; offset + limit must stay under 20,000), sort
// (createdAt by default for alerts, insertedAt for incidents; updatedAt
// allowed) and order (desc by default), and a search query. Users (GET
// /v2/users): offset and limit, sort username by default, order asc by
// default. Services (GET /v1/services): offset and limit (at most 100), sort
// name, order desc by default. Teams, schedules (expand=rotation adds each
// schedule's rotations), escalations and integrations come whole, without
// paging; heartbeats too, under data.heartbeats. A team's members come with
// the team (GET /v2/teams/:id). The account (GET /v2/account) has its name
// and plan. One 429 on the way, with Opsgenie's X-RateLimit-* headers.

const ORIGIN = 'https://api.eu.opsgenie.com';
const API_KEY = '3f1c9a2e-7b4d-4e8a-9c01-5d6e7f8a9b0c';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const COUNTS = { alerts: 1250, incidents: 140, users: 230, teams: 9, schedules: 6, escalations: 7, services: 130, integrations: 15, heartbeats: 11 };

const iso = (t) => new Date(t).toISOString();
const pad = (k, n) => String(k).padStart(n, '0');
const uuid = (prefix, k) => `${prefix}-${pad(k, 4)}-4${pad(k % 1000, 3)}-8000-${pad(k, 12)}`;
let requestNo = 0;
const envelope = (body) => ({ ...body, took: 0.012, requestId: `req-${pad((requestNo += 1), 8)}-0000-4000-8000-000000000000` });
const fail = (status, message) => ({ status, json: envelope({ message }) });

const createOpsgenieApi = () => {
  let data;
  let calls = 0;
  // Times are laid out from DAY0, the UTC midnight 210 days before this
  // module was loaded, so the counts do not change with the time of day.
  // The tests' start date is DAY0 + 100 days.
  const NOW = Date.now();
  const DAY0 = Math.floor((NOW - 210 * DAY) / DAY) * DAY;
  const START = DAY0 + 100 * DAY;

  const userId = (k) => uuid('b7e1aa00', k);
  const teamId = (k) => uuid('c4d2bb00', k);

  const alert = (k, created, updated, status = k % 3 === 0 ? 'open' : 'closed') => ({
    id: uuid('a9f00000', k),
    tinyId: String(1000 + k),
    alias: `host-${k % 40}-${['cpu', 'disk', 'latency', 'errors'][k % 4]}`,
    message: `${['CPU usage', 'Disk usage', 'p99 latency', 'Error rate'][k % 4]} is high on host-${k % 40}`,
    status,
    acknowledged: status === 'closed' || k % 6 === 0,
    isSeen: k % 5 !== 0,
    tags: [`env:${k % 2 ? 'prod' : 'staging'}`, ['cpu', 'disk', 'latency', 'errors'][k % 4]],
    snoozed: k % 50 === 7,
    ...(k % 50 === 7 ? { snoozedUntil: iso(updated + DAY) } : {}),
    count: 1 + (k % 9),
    lastOccurredAt: iso(updated - 10 * MINUTE),
    createdAt: iso(created),
    updatedAt: iso(updated),
    source: k % 2 ? 'Datadog' : 'Prometheus',
    owner: status === 'closed' ? `user${k % 20}@example.com` : '',
    priority: `P${1 + (k % 5)}`,
    responders: [{ type: 'team', id: teamId(k % COUNTS.teams) }, ...(k % 4 === 0 ? [{ type: 'user', id: userId(k % 20) }] : [])],
    integration: { id: uuid('d1e10000', k % 15), name: k % 2 ? 'Datadog' : 'Prometheus', type: k % 2 ? 'Datadog' : 'Prometheus' },
    report: {
      ...(status === 'closed' || k % 6 === 0 ? { ackTime: 60000 + (k % 30) * 1000, acknowledgedBy: `user${k % 20}@example.com` } : {}),
      ...(status === 'closed' ? { closeTime: 600000 + (k % 60) * 1000, closedBy: `user${k % 20}@example.com` } : {}),
    },
  });

  const incident = (k, created, updated, status = ['resolved', 'closed', 'open'][k % 3]) => ({
    id: uuid('e5a00000', k),
    serviceId: uuid('f6b00000', k % COUNTS.services),
    tinyId: String(1 + k),
    message: `Checkout degraded ${k}`,
    status,
    tags: k % 2 ? ['customer-facing'] : [],
    createdAt: iso(created),
    updatedAt: iso(updated),
    priority: `P${1 + (k % 3)}`,
    responders: [{ type: 'team', id: teamId(k % COUNTS.teams) }],
    impactedServices: [uuid('f6b00000', k % COUNTS.services), ...(k % 4 === 0 ? [uuid('f6b00000', (k + 1) % COUNTS.services)] : [])],
  });

  const user = (k) => ({
    blocked: k % 37 === 0,
    verified: k % 11 !== 0,
    id: userId(k),
    username: `user${pad(k, 3)}@example.com`,
    fullName: `User ${k}`,
    role: { id: ['Owner', 'Admin', 'User', 'Stakeholder'][k === 0 ? 0 : 1 + (k % 3)], name: ['Owner', 'Admin', 'User', 'Stakeholder'][k === 0 ? 0 : 1 + (k % 3)] },
    timeZone: k % 2 ? 'Europe/Skopje' : 'America/New_York',
    locale: 'en_US',
    userAddress: { country: k % 2 ? 'MK' : 'US', state: '', city: k % 2 ? 'Skopje' : 'New York', line: '', zipCode: '' },
    ...(k % 10 === 0 ? { tags: ['oncall'], details: { team: ['core'] } } : {}),
    createdAt: iso(DAY0 - 300 * DAY + k * HOUR),
  });

  const team = (k) => ({ id: teamId(k), name: `team-${k}`, description: k % 3 ? `Owns service group ${k}` : '' });
  // Team k has 3 + k members; the first is its admin, the others have no
  // role (Opsgenie's default, user).
  const members = (k) => Array.from({ length: 3 + k }, (_, j) => ({ user: { id: userId(k * 20 + j), username: `user${pad(k * 20 + j, 3)}@example.com` }, ...(j === 0 ? { role: 'admin' } : {}) }));

  const rotation = (s, j) => ({
    id: uuid('aa110000', s * 10 + j),
    name: `Rota ${s}-${j}`,
    startDate: iso(DAY0 + s * DAY),
    ...(j === 2 ? { endDate: iso(DAY0 + 400 * DAY) } : {}),
    type: ['weekly', 'daily', 'hourly'][j % 3],
    length: 1 + j,
    participants: [{ type: 'user', id: userId(s), username: `user${pad(s, 3)}@example.com` }, { type: 'team', id: teamId(s % COUNTS.teams), name: `team-${s % COUNTS.teams}` }],
    ...(j === 1 ? { timeRestriction: { type: 'time-of-day', restriction: { startHour: 9, startMin: 0, endHour: 17, endMin: 0 } } } : {}),
  });

  const schedule = (k) => ({
    id: uuid('bb220000', k),
    name: `schedule-${k}`,
    description: k % 2 ? `On call for team-${k}` : '',
    timezone: k % 2 ? 'Europe/Skopje' : 'America/New_York',
    enabled: k !== 4,
    ...(k === 5 ? {} : { ownerTeam: { id: teamId(k), name: `team-${k}` } }),
    rotations: Array.from({ length: 1 + (k % 3) }, (_, j) => rotation(k, j)),
  });

  const escalation = (k) => ({
    id: uuid('cc330000', k),
    name: `escalation-${k}`,
    ...(k % 2 ? { description: `Escalate team-${k}` } : {}),
    ...(k === 0 ? {} : { ownerTeam: { id: teamId(k % COUNTS.teams), name: `team-${k % COUNTS.teams}` } }),
    rules: [
      { condition: 'if-not-acked', notifyType: 'default', delay: { timeAmount: 0, timeUnit: 'minutes' }, recipient: { type: 'schedule', id: uuid('bb220000', k % COUNTS.schedules), name: `schedule-${k % COUNTS.schedules}` } },
      { condition: 'if-not-closed', notifyType: 'all', delay: { timeAmount: 15, timeUnit: 'minutes' }, recipient: { type: 'team', id: teamId(k % COUNTS.teams), name: `team-${k % COUNTS.teams}` } },
    ],
    ...(k % 3 ? { repeat: { waitInterval: 10, count: 2, resetRecipientStates: false, closeAlertAfterAll: k % 2 === 0 } } : {}),
  });

  const service = (k) => ({ teamId: teamId(k % COUNTS.teams), name: `service-${pad(k, 3)}`, description: k % 4 ? `Service number ${k}` : '', id: uuid('f6b00000', k), tags: k % 5 ? ['tier-2'] : ['tier-1', 'critical'], isExternal: k % 17 === 0 });
  const integration = (k) => ({ id: uuid('d1e10000', k), name: ['Datadog', 'Prometheus', 'Email', 'API'][k % 4] + (k > 3 ? ` ${k}` : ''), enabled: k % 6 !== 5, type: ['Datadog', 'Prometheus', 'Email', 'API'][k % 4], ...(k % 3 === 0 ? { teamId: teamId(k % COUNTS.teams) } : {}) });
  const heartbeat = (k) => ({ name: `hb-${k}`, description: `Heartbeat of job ${k}`, interval: [5, 1, 10][k % 3], intervalUnit: k % 4 ? 'minutes' : 'hours', enabled: k % 5 !== 2, ...(k % 3 === 2 ? {} : { ownerTeam: { id: teamId(k % COUNTS.teams), name: `team-${k % COUNTS.teams}` } }), alertMessage: `Heartbeat [hb-${k}] is expired.`, alertTags: k % 2 ? ['cron'] : [], alertPriority: 'P3' });

  const build = () => {
    data = {
      // One alert every 4 hours from DAY0, changed 30 minutes to 3.5 hours
      // after it was created.
      alerts: Array.from({ length: COUNTS.alerts }, (_, k) => alert(k, DAY0 + k * 4 * HOUR, DAY0 + k * 4 * HOUR + (k % 4) * HOUR + 30 * MINUTE)),
      // One incident every 30 hours, changed 1 to 5 hours later.
      incidents: Array.from({ length: COUNTS.incidents }, (_, k) => incident(k, DAY0 + k * 30 * HOUR, DAY0 + k * 30 * HOUR + (k % 3) * 2 * HOUR + HOUR)),
      users: Array.from({ length: COUNTS.users }, (_, k) => user(k)),
      teams: Array.from({ length: COUNTS.teams }, (_, k) => ({ ...team(k), members: members(k) })),
      schedules: Array.from({ length: COUNTS.schedules }, (_, k) => schedule(k)),
      escalations: Array.from({ length: COUNTS.escalations }, (_, k) => escalation(k)),
      services: Array.from({ length: COUNTS.services }, (_, k) => service(k)),
      integrations: Array.from({ length: COUNTS.integrations }, (_, k) => integration(k)),
      heartbeats: Array.from({ length: COUNTS.heartbeats }, (_, k) => heartbeat(k)),
    };
  };
  build();

  const intParam = (req, name, def) => {
    if (!req.query.has(name)) return def;
    const v = Number(req.query.get(name));
    return Number.isInteger(v) && v >= 0 ? v : null;
  };

  // A paged list: offset, limit, sort and order as the endpoint documents.
  const paged = (req, rows, { sorts, sort: defSort, order: defOrder, limitDefault = 20, cap = null }) => {
    const offset = intParam(req, 'offset', 0);
    const limit = intParam(req, 'limit', limitDefault);
    if (offset === null) return fail(422, 'Offset should be a non-negative integer');
    if (!limit || limit > 100) return fail(422, 'Limit should be between 1 and 100');
    if (cap && offset + limit >= cap) return fail(422, 'Sum of offset and limit should be lower than 20K');
    const sort = req.query.get('sort') || defSort;
    if (!sorts.includes(sort)) return fail(422, `Sort field [${sort}] is not supported`);
    const order = (req.query.get('order') || defOrder).toLowerCase();
    if (!['asc', 'desc'].includes(order)) return fail(422, `Order [${order}] is not supported`);
    const key = (r) => r[sort] ?? '';
    const sorted = rows.slice().sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
    if (order === 'desc') sorted.reverse();
    const page = sorted.slice(offset, offset + limit);
    const link = (o) => `${ORIGIN}${req.path}?offset=${o}&limit=${limit}&sort=${sort}&order=${order}`;
    const paging = { first: link(0), last: link(Math.max(0, Math.floor((sorted.length - 1) / limit) * limit)) };
    if (offset + limit < sorted.length) paging.next = link(offset + limit);
    return { json: envelope({ data: page, paging, ...(req.path === '/v2/users' ? { totalCount: sorted.length } : {}) }) };
  };

  // The few search terms the tests use: field:value on status, priority or
  // a tag.
  const search = (req, rows) => {
    const q = (req.query.get('query') || '').trim();
    if (!q) return rows;
    const m = /^(\w+)\s*:\s*(\S+)$/.exec(q);
    if (!m) return null;
    const [, field, value] = m;
    if (field === 'tag') return rows.filter((r) => (r.tags || []).includes(value));
    return rows.filter((r) => String(r[field]) === value);
  };

  const handler = (req) => {
    if (req.headers.authorization !== `GenieKey ${API_KEY}`) return fail(401, 'Could not authenticate');
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'x-ratelimit-state': 'THROTTLED', 'x-ratelimit-reason': 'ACCOUNT', 'x-ratelimit-period-in-sec': '1' }, json: envelope({ message: 'You are making too many requests! To avoid errors, we recommend you limit requests.' }) };
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    const p = req.path;
    if (p === '/v2/account') return { json: envelope({ data: { name: 'rosetta-test', userCount: data.users.length, plan: { maxUserCount: 500, name: 'Standard', isYearly: true } } }) };
    if (p === '/v2/alerts') {
      const rows = search(req, data.alerts);
      if (!rows) return fail(422, 'Invalid query');
      return paged(req, rows, { sorts: ['createdAt', 'updatedAt', 'tinyId', 'alias', 'message', 'status', 'count', 'lastOccurredAt'], sort: 'createdAt', order: 'desc', cap: 20000 });
    }
    if (p === '/v1/incidents') {
      const rows = search(req, data.incidents);
      if (!rows) return fail(422, 'Invalid query');
      return paged(req, rows.map((r) => ({ insertedAt: r.createdAt, ...r })), { sorts: ['createdAt', 'insertedAt', 'updatedAt', 'status', 'priority'], sort: 'insertedAt', order: 'desc' });
    }
    if (p === '/v2/users') return paged(req, data.users, { sorts: ['username', 'fullName', 'createdAt'], sort: 'username', order: 'asc', limitDefault: 100 });
    if (p === '/v1/services') return paged(req, data.services, { sorts: ['name', 'createdAt', 'updatedAt', 'insertedAt', 'isExternal'], sort: 'name', order: 'desc' });
    if (p === '/v2/teams') return { json: envelope({ data: data.teams.map(({ members: _m, ...t }) => t) }) };
    const teamMatch = /^\/v2\/teams\/([^/]+)$/.exec(p);
    if (teamMatch) {
      const t = data.teams.find((x) => x.id === teamMatch[1]);
      return t ? { json: envelope({ data: t }) } : fail(404, `No team exists with id [${teamMatch[1]}]`);
    }
    if (p === '/v2/schedules') {
      const expand = (req.query.get('expand') || '').split(',').includes('rotation');
      return { json: envelope({ data: data.schedules.map((s) => (expand ? s : { ...s, rotations: [] })), expandable: ['rotation'] }) };
    }
    if (p === '/v2/escalations') return { json: envelope({ data: data.escalations }) };
    if (p === '/v2/integrations') return { json: { code: 200, ...envelope({ data: data.integrations }) } };
    if (p === '/v2/heartbeats') return { json: envelope({ data: { heartbeats: data.heartbeats } }) };
    return fail(404, 'Could not find the requested resource');
  };

  return {
    apiKey: API_KEY,
    origin: ORIGIN,
    handler,
    startDate: iso(START).slice(0, 10),
    data: () => data,
    // Three new alerts and four changed ones (one created long before the
    // start date); a new incident and a resolved one; a new user, service,
    // team member and rotation.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 3; k += 1) data.alerts.push(alert(COUNTS.alerts + k, now - (3 - k) * 10 * MINUTE, now - (3 - k) * 10 * MINUTE + MINUTE, 'open'));
      for (const k of [10, 700, 900, 1200]) {
        const a = data.alerts[k];
        data.alerts[k] = alert(k, Date.parse(a.createdAt), now - 15 * MINUTE, 'closed');
      }
      data.incidents.push(incident(COUNTS.incidents, now - HOUR, now - 30 * MINUTE, 'open'));
      const last = data.incidents[COUNTS.incidents - 1];
      data.incidents[COUNTS.incidents - 1] = incident(COUNTS.incidents - 1, Date.parse(last.createdAt), now - 20 * MINUTE, 'resolved');
      data.users.push(user(COUNTS.users));
      data.services.push(service(COUNTS.services));
      data.teams[0].members.push({ user: { id: userId(COUNTS.users), username: `user${pad(COUNTS.users, 3)}@example.com` }, role: 'user' });
      data.schedules[0].rotations.push(rotation(0, 9));
    },
  };
};

module.exports = { createOpsgenieApi, ORIGIN };
