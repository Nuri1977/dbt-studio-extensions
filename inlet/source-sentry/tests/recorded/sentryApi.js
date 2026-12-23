'use strict';
// Recorded Sentry web API (v0) for the tests, written from Sentry's API
// reference (docs.sentry.io/api), in the shape it documents. NOT captured from
// a real organization: every record here is sample data made up for the tests.
//
// https://sentry.io/api/0, Authorization: Bearer <auth token>. Lists answer a
// JSON array and page with a Link header that always has a "previous" and a
// "next" part, each with results="true" or "false" and a cursor
// "<id>:<offset>:<is_prev>"; the next part of the last page says
// results="false" (and asking for it gives an empty page). per_page (projects,
// teams, releases, repos) and limit (issues) up to 100; events 100 a page.
// Issues: query (an empty query means all; without one, is:unresolved), start
// and end in ISO 8601 (issues seen in that window), sort=date (last seen,
// newest first), collapse. A project's events: start and end, newest first.
// Errors as { detail }: 401 for a bad token, 404 for an unknown organization
// or project, 400 for a bad parameter, and one 429.

const ORIGIN = 'https://sentry.io';
const TOKEN = 'sntryu_recorded-sentry-token';
const ORG = 'rosetta-labs';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-06-01T00:00:00Z');
const BEFORE = Date.parse('2025-02-01T00:00:00Z');

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const isoMs = (ms) => new Date(ms).toISOString();
const hex = (n, len = 32) => (n.toString(16).padStart(8, '0').repeat(Math.ceil(len / 8))).slice(0, len);
const PLATFORMS = ['python', 'javascript-react', 'node', 'python-django', 'android', 'go'];

const createSentryApi = () => {
  let data;
  let calls = 0;

  const project = (k) => ({
    id: String(4500 + k),
    slug: `app-${k}`,
    name: `App ${k}`,
    platform: PLATFORMS[k % PLATFORMS.length],
    dateCreated: isoMs(BEFORE - (10 - k) * DAY),
    isBookmarked: k === 0,
    isMember: true,
    features: ['releases', 'minidump'],
    firstEvent: k === 5 ? null : isoMs(BEFORE - (9 - k) * DAY),
    firstTransactionEvent: k % 2 === 0,
    access: [],
    hasAccess: true,
    hasMinifiedStackTrace: false,
    hasMonitors: false,
    hasProfiles: false,
    hasReplays: k === 1,
    hasSessions: k % 2 === 1,
    isInternal: false,
    isPublic: false,
    avatar: { avatarType: 'letter_avatar', avatarUuid: null },
    color: '#3f70bf',
    status: 'active',
    team: k === 5 ? null : { id: String(100 + (k % 4)), name: `Team ${k % 4}`, slug: `team-${k % 4}` },
    teams: k === 5 ? [] : [{ id: String(100 + (k % 4)), name: `Team ${k % 4}`, slug: `team-${k % 4}` }],
    platforms: [PLATFORMS[k % PLATFORMS.length]],
    environments: ['production', ...(k % 2 ? ['staging'] : [])],
    latestRelease: k === 5 ? null : { version: `app-${k}@1.${k}.0` },
  });

  const team = (k) => ({
    id: String(100 + k),
    slug: `team-${k}`,
    name: `Team ${k}`,
    dateCreated: isoMs(BEFORE - 30 * DAY + k * DAY),
    isMember: k === 0,
    teamRole: k === 0 ? 'admin' : null,
    flags: { 'idp:provisioned': false },
    access: ['member:read', 'org:read', 'event:read', 'project:read', 'team:read'],
    hasAccess: true,
    isPending: false,
    memberCount: 3 + k,
    avatar: { avatarType: 'letter_avatar', avatarUuid: null, avatarUrl: null },
  });

  const member = (k, at) => {
    const pending = k % 25 === 24;
    return {
      id: String(70000 + k),
      email: `member${k}@example.com`,
      name: pending ? `member${k}@example.com` : `Member ${k}`,
      user: pending
        ? null
        : {
            id: String(880000 + k),
            name: `Member ${k}`,
            username: `member${k}`,
            email: `member${k}@example.com`,
            avatarUrl: 'https://gravatar.com/avatar/x?s=32&d=mm',
            isActive: k !== 7,
            hasPasswordAuth: true,
            isManaged: false,
            dateJoined: isoMs(at),
            lastLogin: isoMs(at + 30 * DAY),
            has2fa: k % 3 === 0,
            lastActive: isoMs(at + 31 * DAY),
            isSuperuser: false,
            isStaff: false,
            experiments: {},
            emails: [{ id: String(880000 + k), email: `member${k}@example.com`, is_verified: true }],
            avatar: { avatarType: 'letter_avatar', avatarUuid: null, avatarUrl: null },
          },
      orgRole: k === 0 ? 'owner' : k < 4 ? 'manager' : 'member',
      pending,
      expired: false,
      flags: { 'idp:provisioned': false, 'idp:role-restricted': false, 'sso:linked': false, 'sso:invalid': false, 'member-limit:restricted': false, 'partnership:restricted': false },
      dateCreated: isoMs(at),
      inviteStatus: pending ? 'requested_to_be_invited' : 'approved',
      inviterName: pending ? 'Member 0' : null,
    };
  };

  const repo = (k) => ({
    id: String(300 + k),
    name: `rosetta/service-${k}`,
    url: `https://github.com/rosetta/service-${k}`,
    provider: { id: 'integrations:github', name: 'GitHub' },
    status: 'active',
    dateCreated: isoMs(BEFORE + k * DAY),
    integrationId: '41',
    externalSlug: `rosetta/service-${k}`,
    externalId: String(9900 + k),
  });

  const release = (k, at) => {
    const p = k % 5;
    const version = `app-${p}@1.${Math.floor(k / 5)}.0`;
    return {
      id: 21000 + k,
      version,
      shortVersion: version,
      status: k % 40 === 0 ? 'archived' : 'open',
      versionInfo: { package: `app-${p}`, version: { raw: `1.${Math.floor(k / 5)}.0`, major: 1, minor: Math.floor(k / 5), patch: 0, pre: null, buildCode: null, components: 3 }, description: `1.${Math.floor(k / 5)}.0`, buildHash: null },
      ref: k % 3 ? null : hex(k, 40),
      url: null,
      dateReleased: k % 4 === 0 ? null : isoMs(at + HOUR),
      dateCreated: isoMs(at),
      data: {},
      newGroups: k % 7,
      owner: null,
      commitCount: k % 9,
      lastCommit: k % 3 ? null : { id: hex(k, 40), message: `Commit ${k}`, dateCreated: isoMs(at - HOUR) },
      deployCount: k % 2,
      lastDeploy: k % 2 ? { id: String(5000 + k), environment: 'production', dateStarted: null, dateFinished: isoMs(at + 2 * HOUR), name: null, url: null } : null,
      authors: [],
      projects: [{ id: 4500 + p, slug: `app-${p}`, name: `App ${p}`, newGroups: k % 7, platform: PLATFORMS[p], platforms: [PLATFORMS[p]], hasHealthData: false }],
      firstEvent: isoMs(at + HOUR),
      lastEvent: isoMs(at + 5 * HOUR),
      currentProjectMeta: {},
      userAgent: null,
    };
  };

  const issue = (k, firstSeen, lastSeen, extra = {}) => {
    const p = k % 5;
    return {
      annotations: [],
      assignedTo: k % 6 === 0 ? { type: 'user', id: String(880000 + (k % 10)), name: `Member ${k % 10}`, email: `member${k % 10}@example.com` } : k % 6 === 1 ? { type: 'team', id: String(100 + (k % 4)), name: `team-${k % 4}` } : null,
      count: String(10 + k * 3),
      culprit: `app.module${k % 13} in handler`,
      firstSeen: isoMs(firstSeen),
      filtered: null,
      hasSeen: k % 2 === 0,
      id: String(6100000 + k),
      isBookmarked: false,
      isPublic: false,
      isSubscribed: k % 3 === 0,
      lastSeen: isoMs(lastSeen),
      level: ['error', 'error', 'warning', 'fatal', 'info'][k % 5],
      logger: k % 4 === 0 ? 'django.request' : null,
      metadata: { type: k % 2 ? 'TypeError' : 'ValueError', value: `bad value ${k}`, filename: `app/module${k % 13}.py`, function: 'handler' },
      numComments: k % 8 === 0 ? 2 : 0,
      permalink: `https://${ORG}.sentry.io/issues/${6100000 + k}/`,
      project: { id: String(4500 + p), name: `App ${p}`, slug: `app-${p}`, platform: PLATFORMS[p] },
      shareId: null,
      shortId: `APP-${p}-${k.toString(36).toUpperCase()}`,
      priority: ['high', 'medium', 'low'][k % 3],
      priorityLockedAt: null,
      owners: null,
      platform: PLATFORMS[p],
      lifetime: { count: String(10 + k * 3), userCount: k % 50, firstSeen: isoMs(firstSeen), lastSeen: isoMs(lastSeen) },
      status: k % 10 === 3 ? 'resolved' : k % 10 === 7 ? 'ignored' : 'unresolved',
      substatus: k % 10 === 3 ? null : k % 10 === 7 ? 'archived_forever' : 'ongoing',
      statusDetails: k % 10 === 3 ? { inRelease: `app-${p}@1.2.0` } : {},
      subscriptionDetails: null,
      title: `${k % 2 ? 'TypeError' : 'ValueError'}: bad value ${k}`,
      type: 'error',
      userCount: k % 50,
      isUnhandled: k % 4 === 1,
      issueCategory: 'error',
      issueType: 'error',
      sessionCount: 0,
      latestEventHasAttachments: false,
      matchingEventId: null,
      matchingEventEnvironment: null,
      ...extra,
    };
  };

  const event = (k, project, at) => ({
    eventID: hex(0xe0000000 + k),
    id: hex(0xe0000000 + k),
    tags: [
      { key: 'environment', value: k % 3 ? 'production' : 'staging' },
      { key: 'level', value: k % 7 ? 'error' : 'fatal' },
      { key: 'release', value: `${project.slug}@1.${k % 9}.0` },
      { key: 'server_name', value: `web-${k % 4}` },
    ],
    dateCreated: iso(at),
    user: k % 5 === 0 ? { id: String(k % 37), email: `user${k % 37}@example.com`, username: null, ip_address: '203.0.113.1', name: null, data: null } : null,
    message: '',
    title: `${k % 2 ? 'TypeError' : 'ValueError'}: bad value ${k % 450}`,
    platform: project.platform,
    'event.type': 'error',
    groupID: String(6100000 + (k % 450)),
    crashFile: null,
    location: `app/module${k % 13}.py`,
    culprit: `app.module${k % 13} in handler`,
    projectID: project.id,
    metadata: { type: k % 2 ? 'TypeError' : 'ValueError', value: `bad value ${k % 450}`, filename: `app/module${k % 13}.py` },
  });

  const build = () => {
    const projects = Array.from({ length: 6 }, (_, k) => project(k));
    const teams = Array.from({ length: 4 }, (_, k) => team(k));
    const members = Array.from({ length: 130 }, (_, k) => member(k, BEFORE + k * 6 * HOUR));
    const repos = Array.from({ length: 5 }, (_, k) => repo(k));
    const releases = Array.from({ length: 230 }, (_, k) => release(k, T0 + k * 30 * HOUR));
    // 480 issues: 30 last seen before the start date, 450 seen every 15
    // hours from June 2025.
    const issues = [
      ...Array.from({ length: 30 }, (_, k) => issue(1000 + k, BEFORE - 20 * DAY + k * HOUR, BEFORE + k * 2 * HOUR)),
      ...Array.from({ length: 450 }, (_, k) => issue(k, T0 - 10 * DAY + k * 7 * HOUR, T0 + k * 15 * HOUR + 7 * 60000)),
    ];
    // Events: 40 before the start date, then 1,260 every 5 hours over the
    // six projects (the sixth, with no team, has none).
    const events = [];
    for (let k = 0; k < 40; k += 1) events.push(event(k, projects[k % 5], BEFORE + k * HOUR));
    for (let k = 40; k < 1300; k += 1) events.push(event(k, projects[k % 5], T0 + (k - 40) * 5 * HOUR + 11 * 60000));
    data = { projects, teams, members, repos, releases, issues, events };
  };
  build();

  const fail = (status, detail, headers) => ({ status, json: { detail }, headers });

  // One page of rows, with Sentry's Link header.
  const paged = (rows, req, size) => {
    let offset = 0;
    const cursor = req.query.get('cursor');
    if (cursor) {
      const m = /^(\d+):(\d+):([01])$/.exec(cursor);
      if (!m) return fail(400, 'Invalid cursor parameter.');
      offset = Number(m[2]);
    }
    const page = rows.slice(offset, offset + size);
    const link = (at, prev, more) => {
      const q = new URLSearchParams(req.query);
      q.set('cursor', `0:${at}:${prev}`);
      return `<${ORIGIN}${req.path}?${q}>; rel="${prev ? 'previous' : 'next'}"; results="${more}"; cursor="0:${at}:${prev}"`;
    };
    const header = [link(Math.max(0, offset - size), 1, offset > 0), link(offset + size, 0, offset + size < rows.length)].join(', ');
    return { json: page, headers: { link: header } };
  };

  const size = (req, name, max = 100) => {
    if (!req.query.has(name)) return max;
    const n = Number(req.query.get(name));
    return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
  };

  const window = (req) => {
    const start = req.query.get('start');
    const end = req.query.get('end');
    if ((start === null) !== (end === null)) return { error: fail(400, 'start and end are both required') };
    if (start === null) return { start: Date.now() - (req.query.get('statsPeriod') === '' ? 90 : 14) * DAY, end: Date.now() };
    const a = Date.parse(start);
    const b = Date.parse(end);
    if (!Number.isFinite(a) || !Number.isFinite(b) || !/Z$|[+-]\d{2}:?\d{2}$/.test(start)) return { error: fail(400, 'start and end must be ISO 8601 times') };
    return { start: a, end: b };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'Invalid token');
    calls += 1;
    if (calls === 6) return fail(429, 'You are attempting to use this endpoint too frequently. Limit is 40 requests in 1 seconds', { 'x-sentry-rate-limit-remaining': '0', 'x-sentry-rate-limit-limit': '40' });
    if (req.method !== 'GET') return fail(405, 'Method "' + req.method + '" not allowed.');
    let m = /^\/api\/0\/organizations\/([^/]+)\/(projects|teams|members|repos|releases|issues)\/$/.exec(req.path);
    if (m) {
      if (m[1] !== ORG) return fail(404, 'The requested resource does not exist');
      const kind = m[2];
      if (kind === 'issues') {
        const limit = size(req, 'limit');
        if (limit === null) return fail(400, 'limit: Ensure this value is less than or equal to 100.');
        const w = window(req);
        if (w.error) return w.error;
        const query = req.query.has('query') ? req.query.get('query') : 'is:unresolved';
        if (query !== '' && query !== 'is:unresolved') return fail(400, `Error parsing search query: ${query}`);
        const rows = data.issues
          .filter((i) => Date.parse(i.lastSeen) >= w.start && Date.parse(i.firstSeen) <= w.end && (query === '' || i.status === 'unresolved'))
          .sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : 0))
          .map((i) => (req.query.get('collapse') === 'stats' ? i : { ...i, stats: { '24h': [[1541455200, 473]] } }));
        return paged(rows, req, limit);
      }
      if (kind === 'members') return paged(data.members, req, 100);
      const perPage = size(req, 'per_page');
      if (perPage === null) return fail(400, 'per_page: Ensure this value is less than or equal to 100.');
      const rows = kind === 'releases' ? data.releases.slice().sort((a, b) => (a.dateCreated < b.dateCreated ? 1 : -1)) : kind === 'repos' ? data.repos : data[kind];
      return paged(rows, req, perPage);
    }
    m = /^\/api\/0\/projects\/([^/]+)\/([^/]+)\/events\/$/.exec(req.path);
    if (m) {
      if (m[1] !== ORG) return fail(404, 'The requested resource does not exist');
      const p = data.projects.find((x) => x.slug === m[2]);
      if (!p) return fail(404, 'The requested resource does not exist');
      const w = window(req);
      if (w.error) return w.error;
      const rows = data.events
        .filter((e) => e.projectID === p.id && Date.parse(e.dateCreated) >= w.start && Date.parse(e.dateCreated) <= w.end)
        .sort((a, b) => (a.dateCreated < b.dateCreated ? 1 : a.dateCreated > b.dateCreated ? -1 : 0));
      return paged(rows, req, 100);
    }
    return fail(404, 'The requested resource does not exist');
  };

  return {
    origin: ORIGIN,
    token: TOKEN,
    org: ORG,
    handler,
    reset: build,
    // One new project with three events; one new member and one new
    // repository; two new releases; six new issues, four seen again and one
    // of them resolved; twenty new events over the first five projects.
    advance: () => {
      const now = Date.now();
      const fresh = project(6);
      data.projects.push(fresh);
      for (let k = 0; k < 3; k += 1) data.events.push(event(2000 + k, fresh, now - (30 - k) * 60000));
      data.members.push(member(130, now - DAY));
      data.repos.push(repo(5));
      data.releases.push(release(230, now - 3 * HOUR), release(231, now - 2 * HOUR));
      for (let k = 0; k < 6; k += 1) data.issues.push(issue(500 + k, now - 5 * HOUR + k * 60000, now - 3 * HOUR + k * 60000));
      for (const id of ['6100010', '6100020', '6100030', '6100040']) {
        const i = data.issues.find((x) => x.id === id);
        Object.assign(i, { lastSeen: isoMs(now - 40 * 60000), count: String(Number(i.count) + 5), lifetime: { ...i.lifetime, lastSeen: isoMs(now - 40 * 60000) } });
      }
      Object.assign(data.issues.find((x) => x.id === '6100020'), { status: 'resolved', substatus: null, statusDetails: { inNextRelease: true } });
      for (let k = 0; k < 20; k += 1) data.events.push(event(3000 + k, data.projects[k % 5], now - 2 * HOUR + k * 60000));
    },
  };
};

module.exports = { createSentryApi };
