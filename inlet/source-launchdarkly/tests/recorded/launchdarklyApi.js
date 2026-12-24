'use strict';
// Recorded LaunchDarkly REST API (v2) for the tests, written by hand from
// LaunchDarkly's API reference (apidocs.launchdarkly.com), in the shape it
// documents. NOT captured from a real account: every record here is sample
// data made up for the tests.
//
// https://app.launchdarkly.com/api/v2, signed in with the access token as the
// whole Authorization header (no prefix); a wrong token answers 401
// { code: 'unauthorized', message: 'Invalid access token' }. Lists answer
// { items, totalCount, _links: { self, next } } and page with limit and
// offset; next.href is a path from the host (/api/v2/...), there only while
// more follow. Flags (GET /flags/{project}) carry an environments map keyed by
// environment key, limited to one environment with env=. Segments (GET
// /segments/{project}/{env}) sort with sort=-lastModified. The audit log (GET
// /auditlog) answers newest first, at most 20 entries, between after and
// before (Unix milliseconds, both exclusive). One 429 on the way.

const ORIGIN = 'https://app.launchdarkly.com';
const TOKEN = 'api-0c1d2e3f-recorded-launchdarkly-token-0000';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2024-03-01T00:00:00Z');
const ENVS = ['production', 'staging', 'test'];
const PROJECTS = ['web', 'mobile', 'platform'];

const createLaunchDarklyApi = () => {
  const NOW = Date.now();
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  let calls = 0;
  const flag = (p, k) => ({
    key: `${PROJECTS[p]}-flag-${k}`,
    name: `${PROJECTS[p]} flag ${k}`,
    description: k % 3 ? `Turns on feature ${k}` : '',
    kind: k % 4 ? 'boolean' : 'multivariate',
    _version: 1 + (k % 5),
    temporary: k % 2 === 0,
    archived: k % 15 === 14,
    archivedDate: k % 15 === 14 ? T0 + 200 * DAY : undefined,
    deprecated: false,
    tags: [`team-${k % 3}`],
    variations: k % 4 ? [{ _id: 'v0', value: true }, { _id: 'v1', value: false }] : [{ _id: 'v0', value: 'a' }, { _id: 'v1', value: 'b' }, { _id: 'v2', value: 'c' }],
    defaults: { onVariation: 0, offVariation: 1 },
    clientSideAvailability: { usingMobileKey: p === 1, usingEnvironmentId: p === 0 },
    customProperties: {},
    maintainerId: `m${k % 7}`,
    _maintainer: { _id: `m${k % 7}`, email: `dev${k % 7}@example.com`, firstName: 'Dev', lastName: `${k % 7}`, role: 'writer' },
    creationDate: T0 + p * DAY + k * HOUR,
    environments: Object.fromEntries(ENVS.map((e, i) => [e, { on: (k + i) % 2 === 0, archived: false, version: 3 + i, offVariation: 1, fallthrough: { variation: 0 }, trackEvents: false, trackEventsFallthrough: false, lastModified: T0 + 100 * DAY + k * HOUR, _summary: { variations: { 0: { rules: 0, targets: k % 3 } } }, _environmentName: e }])),
    _links: { self: { href: `/api/v2/flags/${PROJECTS[p]}/${PROJECTS[p]}-flag-${k}` } },
  });
  const segment = (p, e, k, modified) => ({
    key: `seg-${k}`,
    name: `Segment ${k}`,
    description: '',
    tags: [],
    version: 2,
    generation: 1,
    deleted: false,
    unbounded: k % 6 === 5,
    included: k % 6 === 5 ? [] : [`user-${k}`, `user-${k + 1}`],
    excluded: k % 2 ? [`user-${k + 9}`] : [],
    includedContexts: [],
    excludedContexts: [],
    rules: [{ _id: `r${k}`, clauses: [{ attribute: 'country', op: 'in', values: ['MK'] }] }],
    creationDate: T0 + k * DAY,
    lastModifiedDate: modified,
    _links: { self: { href: `/api/v2/segments/${PROJECTS[p]}/${ENVS[e]}/seg-${k}` } },
  });
  const member = (k) => ({ _id: `m${k}`, email: `dev${k}@example.com`, firstName: 'Dev', lastName: `${k}`, role: ['reader', 'writer', 'admin', 'owner'][k % 4], customRoles: k % 5 === 0 ? ['release-manager'] : [], teams: k % 3 ? [{ key: `team-${k % 6}`, name: `Team ${k % 6}` }] : [], _pendingInvite: k % 11 === 10, _verified: k % 11 !== 10, mfa: k % 2 ? 'enabled' : 'disabled', creationDate: T0 + k * DAY, _lastSeen: k % 11 === 10 ? 0 : NOW - k * HOUR, version: 1 });
  const audit = (k, t) => ({ _id: `a${String(k).padStart(6, '0')}`, _accountId: 'acct-1', date: t, kind: ['flag', 'segment', 'member'][k % 3], name: `item ${k}`, description: `changed item ${k}`, shortDescription: 'changed', title: `Dev ${k % 7} changed item ${k}`, titleVerb: 'changed', comment: k % 5 ? '' : 'ticket ABC-1', accesses: [{ action: 'updateOn', resource: `proj/web:env/production:flag/web-flag-${k % 45}` }], member: { _id: `m${k % 7}`, email: `dev${k % 7}@example.com` }, target: { name: `item ${k}`, resources: [`proj/web:flag/web-flag-${k % 45}`] } });

  const data = {
    flags: PROJECTS.map((_, p) => Array.from({ length: 45 }, (__, k) => flag(p, k))),
    segments: PROJECTS.map((_, p) => ENVS.map((__, e) => Array.from({ length: 12 }, (___, k) => segment(p, e, k, NOW - (2 + k) * DAY)))),
    members: Array.from({ length: 47 }, (_, k) => member(k)),
    // One entry every two hours for 120 days, the newest 30 minutes before
    // today's UTC midnight, so the count from a day's start does not change
    // with the time of day.
    audit: Array.from({ length: 1440 }, (_, k) => audit(k, MIDNIGHT - 30 * MINUTE - k * 2 * HOUR)),
  };
  const roles = Array.from({ length: 5 }, (_, k) => ({ _id: `role${k}`, key: k ? `role-${k}` : 'release-manager', name: `Role ${k}`, description: '', basePermissions: 'no_access', resourceCategory: 'any', policy: [{ effect: 'allow', actions: ['*'], resources: ['proj/*:env/test'] }], assignedTo: { membersCount: k, teamsCount: k % 2 } }));
  const teams = Array.from({ length: 6 }, (_, k) => ({ key: `team-${k}`, name: `Team ${k}`, description: `Team number ${k}`, members: { totalCount: 4 + k }, roles: { totalCount: 1, items: [{ key: `role-${1 + (k % 4)}`, name: `Role ${1 + (k % 4)}` }] }, _idpSynced: false, _version: 2, _creationDate: T0 + k * DAY, _lastModified: T0 + 50 * DAY + k * DAY }));
  const webhooks = Array.from({ length: 3 }, (_, k) => ({ _id: `wh${k}`, name: `Hook ${k}`, url: `https://hooks.example.com/${k}`, on: k !== 2, tags: [], statements: null, secret: 'never-read' }));
  const projects = PROJECTS.map((key, p) => ({ _id: `p${p}`, key, name: key[0].toUpperCase() + key.slice(1), tags: [], includeInSnippetByDefault: p === 0, defaultClientSideAvailability: { usingMobileKey: false, usingEnvironmentId: true } }));
  const envOf = (p, e) => ({ _id: `e${p}${e}`, key: ENVS[e], name: ENVS[e], color: '417505', apiKey: 'sdk-never-read', mobileKey: 'mob-never-read', defaultTtl: 0, secureMode: false, defaultTrackEvents: false, requireComments: e === 0, confirmChanges: e === 0, critical: e === 0, tags: [], approvalSettings: { required: e === 0 } });
  const metrics = PROJECTS.map((_, p) => Array.from({ length: 8 }, (__, k) => ({ _id: `met${p}${k}`, _versionId: `v${k}`, key: `metric-${k}`, name: `Metric ${k}`, kind: ['pageview', 'click', 'custom'][k % 3], isNumeric: k % 3 === 2, eventKey: k % 3 === 2 ? `event-${k}` : undefined, tags: [], _attachedFlagCount: k % 4, maintainerId: 'm1', archived: false, _creationDate: T0 + k * DAY, lastModified: { date: T0 + 30 * DAY } })));

  const list = (req, rows, max = 20) => {
    const limit = Number(req.query.get('limit') || 20);
    const offset = Number(req.query.get('offset') || 0);
    if (!(limit >= 1 && limit <= max)) return { status: 400, json: { code: 'invalid_request', message: `limit must be between 1 and ${max}` } };
    const items = rows.slice(offset, offset + limit);
    const q = new URLSearchParams(req.query);
    q.set('offset', String(offset + limit));
    const links = { self: { href: req.path, type: 'application/json' } };
    if (offset + limit < rows.length) links.next = { href: `${req.path}?${q}`, type: 'application/json' };
    return { json: { items, totalCount: rows.length, _links: links } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== TOKEN) return { status: 401, json: { code: 'unauthorized', message: 'Invalid access token' } };
    if (req.headers['ld-api-version'] !== '20240415') return { status: 400, json: { code: 'invalid_request', message: 'unknown API version' } };
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '0' }, json: { code: 'rate_limited', message: 'Rate limited' } };
    if (req.method !== 'GET') return { status: 405, json: { code: 'method_not_allowed', message: 'Method not allowed' } };
    const p = req.path.replace(/^\/api\/v2/, '');
    let m;
    if (p === '/projects') return list(req, projects);
    if ((m = /^\/projects\/([^/]+)\/environments$/.exec(p))) {
      const i = PROJECTS.indexOf(m[1]);
      return i < 0 ? { status: 404, json: { code: 'not_found', message: 'Unknown project' } } : list(req, ENVS.map((_, e) => envOf(i, e)));
    }
    if ((m = /^\/flags\/([^/]+)$/.exec(p))) {
      const i = PROJECTS.indexOf(m[1]);
      if (i < 0) return { status: 404, json: { code: 'not_found', message: 'Unknown project' } };
      const env = req.query.get('env');
      const rows = env ? data.flags[i].map((f) => ({ ...f, environments: { [env]: f.environments[env] } })) : data.flags[i];
      return list(req, rows, 100);
    }
    if ((m = /^\/segments\/([^/]+)\/([^/]+)$/.exec(p))) {
      const i = PROJECTS.indexOf(m[1]);
      const e = ENVS.indexOf(m[2]);
      if (i < 0 || e < 0) return { status: 404, json: { code: 'not_found', message: 'Unknown project or environment' } };
      const rows = data.segments[i][e].slice().sort((a, b) => b.lastModifiedDate - a.lastModifiedDate);
      return list(req, rows, 50);
    }
    if ((m = /^\/metrics\/([^/]+)$/.exec(p))) return list(req, metrics[PROJECTS.indexOf(m[1])] || [], 50);
    if (p === '/members') return list(req, data.members);
    if (p === '/teams') return list(req, teams, 100);
    if (p === '/roles') return list(req, roles);
    if (p === '/webhooks') return { json: { items: webhooks, _links: { self: { href: req.path } } } };
    if (p === '/auditlog') {
      const after = Number(req.query.get('after') || 0);
      const before = Number(req.query.get('before') || NOW + DAY);
      const limit = Number(req.query.get('limit') || 10);
      if (!(limit >= 1 && limit <= 20)) return { status: 400, json: { code: 'invalid_request', message: 'limit must be between 1 and 20' } };
      const items = data.audit.filter((a) => a.date > after && a.date < before).sort((a, b) => b.date - a.date).slice(0, limit);
      return { json: { items, _links: { self: { href: req.path } } } };
    }
    return { status: 404, json: { code: 'not_found', message: 'Not found' } };
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    // A new flag in the first project, a changed and a new segment in one
    // environment, a new member, and five new audit log entries.
    advance: () => {
      const now = Date.now();
      data.flags[0].push(flag(0, 45));
      const segs = data.segments[1][0];
      segs[3] = { ...segs[3], version: 3, lastModifiedDate: now - 10 * MINUTE };
      segs.push(segment(1, 0, 12, now - 5 * MINUTE));
      data.members.push(member(47));
      for (let j = 0; j < 5; j += 1) data.audit.unshift(audit(2000 + j, MIDNIGHT - (25 - j * 4) * MINUTE));
    },
  };
};

module.exports = { createLaunchDarklyApi, ORIGIN };
