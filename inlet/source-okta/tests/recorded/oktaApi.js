'use strict';
// Recorded Okta Management API (v1) for the tests, written by hand in the
// shape of Okta's own API reference (developer.okta.com); NOT captured from
// a real org.
//
// https://<org>.okta.com/api/v1, signed in with "Authorization: SSWS
// <API token>". Lists are plain JSON arrays; the next page is the
// rel="next" URL of the Link header (with an opaque after cursor and the
// request's other parameters), there only while more follow; a rel="self"
// link always. limit is capped (200 for users and apps, 1000 for group
// members and the System Log). Users: without search or filter,
// DEPROVISIONED users are left out; search takes expressions such as
// lastUpdated gt "2025-01-01T00:00:00.000Z" (joined with or), and sorts with
// sortBy and sortOrder. Groups search on lastUpdated and
// lastMembershipUpdated. The System Log (/logs) takes since and until (a
// request without until is a polling request, whose answer always has a
// next link) and keeps 90 days. Errors as { errorCode, errorSummary,
// errorLink, errorId, errorCauses }, and one 429 on the way with Okta's
// X-Rate-Limit-* headers.

const ORIGIN = 'https://rosetta-test.okta.com';
const TOKEN = 'recorded-okta-api-token';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const MINUTE = 60 * 1000;
const T0 = Date.parse('2025-01-01T00:00:00Z');

const ts = (t) => new Date(t).toISOString();
const pad = (k, n) => String(k).padStart(n, '0');
const fail = (status, errorCode, errorSummary, errorCauses = [], headers) => ({ status, headers, json: { errorCode, errorSummary, errorLink: errorCode, errorId: `oae${pad(errorCode.length, 19)}`, errorCauses } });
const userId = (k) => `00u${pad(k, 17)}`;
const groupId = (k) => `00g${pad(k, 17)}`;
const appId = (k) => `0oa${pad(k, 17)}`;
const COUNTS = { users: 450, groups: 30, apps: 12, logs: 4800 };

const createOktaApi = () => {
  let data;
  let calls = 0;
  // The System Log is laid out back from when this module was loaded: one
  // event every 30 minutes, the newest 10 minutes before.
  const NOW = Date.now();

  const user = (k, updated, status) => ({
    id: userId(k),
    status,
    created: ts(updated - 30 * DAY),
    activated: status === 'STAGED' ? null : ts(updated - 29 * DAY),
    statusChanged: ts(updated - 29 * DAY),
    lastLogin: k % 4 ? ts(updated - DAY) : null,
    lastUpdated: ts(updated),
    passwordChanged: k % 5 ? ts(updated - 20 * DAY) : null,
    type: { id: k % 10 === 0 ? 'oty00000000000000002' : 'oty00000000000000001' },
    profile: {
      firstName: `First${k}`,
      lastName: `Last${k}`,
      mobilePhone: null,
      secondEmail: k % 9 === 0 ? `alt${k}@example.org` : null,
      login: `user${k}@example.com`,
      email: `user${k}@example.com`,
      displayName: `First${k} Last${k}`,
      title: k % 3 ? 'Engineer' : 'Analyst',
      department: ['Engineering', 'Sales', 'Finance'][k % 3],
      employeeNumber: String(1000 + k),
      ...(k % 10 === 0 ? { contractorAgency: 'Acme Staffing' } : {}),
    },
    credentials: { provider: { type: k % 8 === 0 ? 'ACTIVE_DIRECTORY' : 'OKTA', name: k % 8 === 0 ? 'corp.example.com' : 'OKTA' } },
    _links: { self: { href: `${ORIGIN}/api/v1/users/${userId(k)}` } },
  });

  const statusOf = (k) => (k % 15 === 0 ? 'DEPROVISIONED' : k % 7 === 0 ? 'SUSPENDED' : k % 11 === 0 ? 'STAGED' : 'ACTIVE');

  const group = (k, updated, membership) => ({
    id: groupId(k),
    created: ts(updated - 100 * DAY),
    lastUpdated: ts(updated),
    lastMembershipUpdated: ts(membership),
    objectClass: [k === 0 ? 'okta:user_group' : k > 24 ? 'okta:windows_security_principal' : 'okta:user_group'],
    type: k === 0 ? 'BUILT_IN' : k > 24 ? 'APP_GROUP' : 'OKTA_GROUP',
    profile: k === 0 ? { name: 'Everyone', description: 'All users in your organization' } : { name: `Group ${k}`, description: k % 2 ? `People of group ${k}` : null },
    ...(k > 24 ? { source: { id: appId(0) } } : {}),
    _links: { users: { href: `${ORIGIN}/api/v1/groups/${groupId(k)}/users` } },
  });

  const logEvent = (k, at) => ({
    uuid: `${pad(k, 8)}-1c7b-11ef-9a2c-${pad(k, 12)}`,
    published: ts(at),
    eventType: ['user.session.start', 'user.authentication.sso', 'user.lifecycle.update', 'group.user_membership.add', 'policy.evaluate_sign_on'][k % 5],
    version: '0',
    severity: k % 50 === 0 ? 'WARN' : 'INFO',
    legacyEventType: k % 5 === 0 ? 'core.user_auth.login_success' : null,
    displayMessage: ['User login to Okta', 'User single sign on to app', 'Update user profile', 'Add user to group membership', 'Evaluation of sign-on policy'][k % 5],
    actor: { id: userId(k % 450), type: 'User', alternateId: `user${k % 450}@example.com`, displayName: `First${k % 450} Last${k % 450}`, detailEntry: null },
    client: { userAgent: { rawUserAgent: 'Mozilla/5.0 (Macintosh)', os: 'Mac OS X', browser: 'CHROME' }, zone: 'null', device: 'Computer', id: null, ipAddress: `198.51.100.${k % 250}`, geographicalContext: { city: 'Skopje', state: null, country: k % 3 ? 'North Macedonia' : 'Germany', postalCode: null, geolocation: { lat: 42.0, lon: 21.4 } } },
    device: null,
    authenticationContext: { authenticationProvider: null, credentialProvider: null, credentialType: null, issuer: null, interface: null, authenticationStep: 0, externalSessionId: `102${pad(k, 22)}` },
    displayName: null,
    outcome: { result: k % 13 === 0 ? 'FAILURE' : 'SUCCESS', reason: k % 13 === 0 ? 'INVALID_CREDENTIALS' : null },
    securityContext: { asNumber: 64496, asOrg: 'example', isp: 'example', domain: 'example.net', isProxy: false },
    debugContext: { debugData: { requestId: `req${k}`, requestUri: '/api/v1/authn' } },
    transaction: { type: 'WEB', id: `tx${k}`, detail: {} },
    target: k % 5 === 3 ? [{ id: groupId(k % 30), type: 'UserGroup', alternateId: 'unknown', displayName: `Group ${k % 30}` }] : [],
    request: { ipChain: [{ ip: `198.51.100.${k % 250}`, version: 'V4' }] },
  });

  const build = () => {
    // Users: the first 50 last changed in 2024, then one every 20 hours.
    const users = Array.from({ length: COUNTS.users }, (_, k) => user(k, k < 50 ? T0 - (60 - k) * DAY : T0 + (k - 50) * 20 * HOUR, statusOf(k)));
    // Groups: the first 5 changed (profile and members) in 2024; group 3's
    // members changed in 2025.
    const groups = Array.from({ length: COUNTS.groups }, (_, k) => {
      const updated = k < 5 ? T0 - (50 - k) * DAY : T0 + k * 5 * DAY;
      return group(k, updated, k === 3 ? T0 + 40 * DAY : updated + HOUR);
    });
    const members = {};
    groups.forEach((g, k) => {
      members[g.id] = users.filter((u, i) => u.status !== 'DEPROVISIONED' && (k === 0 || i % (k + 9) === 0)).map((u) => u.id);
    });
    const apps = Array.from({ length: COUNTS.apps }, (_, k) => ({
      id: appId(k),
      orn: `orn:okta:idp:00o1:apps:${appId(k)}`,
      name: ['active_directory', 'salesforce', 'slack', 'bookmark', 'oidc_client', 'zoom'][k % 6],
      label: `App ${k}`,
      status: k === 11 ? 'INACTIVE' : 'ACTIVE',
      lastUpdated: ts(T0 + k * 10 * DAY),
      created: ts(T0 - 200 * DAY + k * DAY),
      accessibility: { selfService: false, errorRedirectUrl: null, loginRedirectUrl: null },
      visibility: { autoSubmitToolbar: false, hide: { iOS: false, web: k === 0 }, appLinks: {} },
      features: k % 6 === 0 ? ['IMPORT_PROFILE_UPDATES', 'IMPORT_NEW_USERS'] : [],
      signOnMode: ['BROWSER_PLUGIN', 'SAML_2_0', 'SAML_2_0', 'BOOKMARK', 'OPENID_CONNECT', 'SAML_2_0'][k % 6],
      credentials: { userNameTemplate: { template: '${source.login}', type: 'BUILT_IN' }, signing: {} },
      settings: { app: {} },
      _links: { groups: { href: `${ORIGIN}/api/v1/apps/${appId(k)}/groups` } },
    }));
    const appGroups = {};
    apps.forEach((a, k) => {
      appGroups[a.id] = Array.from({ length: k % 4 }, (_, j) => ({ id: groupId(1 + ((k + j) % 24)), lastUpdated: ts(T0 + (k + j) * DAY), priority: j, profile: k % 6 === 1 ? { role: 'Standard User' } : {}, _links: {} }));
    });
    const rules = Array.from({ length: 4 }, (_, k) => ({
      type: 'group_rule',
      id: `0pr${pad(k, 17)}`,
      status: k === 3 ? 'INACTIVE' : 'ACTIVE',
      name: `Department rule ${k}`,
      created: ts(T0 - 10 * DAY + k * DAY),
      lastUpdated: ts(T0 + k * DAY),
      conditions: { people: { users: { exclude: [] }, groups: { exclude: [] } }, expression: { value: `user.department=="${['Engineering', 'Sales', 'Finance', 'Legal'][k]}"`, type: 'urn:okta:expression:1.0' } },
      actions: { assignUserToGroups: { groupIds: [groupId(k + 5)] } },
    }));
    const userTypes = [
      { id: 'oty00000000000000001', displayName: 'User', name: 'user', description: 'Okta user profile template with default permission settings', createdBy: '00u00000000000000000', lastUpdatedBy: '00u00000000000000000', created: '2023-04-01T10:00:00.000Z', lastUpdated: '2023-04-01T10:00:00.000Z', default: true, _links: {} },
      { id: 'oty00000000000000002', displayName: 'Contractor', name: 'contractor', description: 'Contractors', createdBy: userId(0), lastUpdatedBy: userId(0), created: '2024-02-01T10:00:00.000Z', lastUpdated: '2024-06-01T10:00:00.000Z', default: false, _links: {} },
    ];
    const logs = Array.from({ length: COUNTS.logs }, (_, k) => logEvent(COUNTS.logs - 1 - k, NOW - (k * 30 + 10) * MINUTE)).reverse();
    data = { users, groups, members, apps, appGroups, rules, userTypes, logs };
  };
  build();

  // An Okta search or filter: comparisons joined with or.
  const parseSearch = (text, fields) => {
    const parts = text.split(/\s+or\s+/i);
    const tests = [];
    for (const part of parts) {
      const m = /^\(?\s*([A-Za-z.]+)\s+(gt|ge|lt|le|eq)\s+"([^"]*)"\s*\)?$/.exec(part.trim());
      if (!m || !fields.includes(m[1])) return null;
      const t = Date.parse(m[3]);
      if (Number.isNaN(t) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(m[3])) return null;
      const [, field, op] = m;
      tests.push((row) => {
        const v = Date.parse(row[field]);
        return op === 'gt' ? v > t : op === 'ge' ? v >= t : op === 'lt' ? v < t : op === 'le' ? v <= t : v === t;
      });
    }
    return (row) => tests.some((f) => f(row));
  };

  // A page of a list, with Okta's Link header.
  const page = (req, rows, max) => {
    const limit = req.query.has('limit') ? Math.min(Number(req.query.get('limit')), max) : max;
    if (!(limit >= 1)) return fail(400, 'E0000001', 'Api validation failed: limit', [{ errorSummary: 'limit: must be a positive number' }]);
    const after = req.query.get('after');
    const offset = after ? Number(Buffer.from(after, 'base64url').toString().slice(1)) : 0;
    const slice = rows.slice(offset, offset + limit);
    const self = `${ORIGIN}${req.path}${req.query.toString() ? `?${req.query.toString()}` : ''}`;
    const links = [`<${self}>; rel="self"`];
    if (offset + limit < rows.length) {
      const q = new URLSearchParams(req.query);
      q.set('after', Buffer.from(`o${offset + limit}`).toString('base64url'));
      q.set('limit', String(limit));
      links.push(`<${ORIGIN}${req.path}?${q.toString()}>; rel="next"`);
    }
    return { json: slice, headers: { link: links.join(', ') } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `SSWS ${TOKEN}`) return fail(401, 'E0000011', 'Invalid token provided');
    calls += 1;
    if (calls === 6) return fail(429, 'E0000047', 'API call exceeded rate limit due to too many requests.', [], { 'x-rate-limit-limit': '600', 'x-rate-limit-remaining': '0', 'x-rate-limit-reset': String(Math.ceil(Date.now() / 1000) + 1) });
    if (req.method !== 'GET') return fail(405, 'E0000022', 'The endpoint does not support the provided HTTP method');
    const p = req.path.replace(/^\/api\/v1/, '');
    if (p === '/users/me') return { json: { ...data.users[1], profile: { ...data.users[1].profile, login: 'reader@example.com' } } };
    if (p === '/users') {
      let rows = data.users;
      const search = req.query.get('search');
      if (search) {
        const f = parseSearch(search, ['lastUpdated', 'created', 'statusChanged', 'lastLogin']);
        if (!f) return fail(400, 'E0000031', 'Invalid search criteria.');
        rows = rows.filter(f);
        if (req.query.get('sortBy') === 'lastUpdated') {
          rows = rows.slice().sort((a, b) => a.lastUpdated.localeCompare(b.lastUpdated) || a.id.localeCompare(b.id));
          if (req.query.get('sortOrder') === 'desc') rows.reverse();
        }
      } else if (!req.query.get('filter')) rows = rows.filter((u) => u.status !== 'DEPROVISIONED');
      return page(req, rows, 200);
    }
    if (p === '/groups') {
      let rows = data.groups;
      const search = req.query.get('search');
      if (search) {
        const f = parseSearch(search, ['lastUpdated', 'lastMembershipUpdated', 'created']);
        if (!f) return fail(400, 'E0000031', 'Invalid search criteria.');
        rows = rows.filter(f);
      }
      return page(req, rows, 10000);
    }
    if (p === '/groups/rules') return page(req, data.rules, 200);
    let m = /^\/groups\/([^/]+)\/users$/.exec(p);
    if (m) {
      const ids = data.members[m[1]];
      if (!ids) return fail(404, 'E0000007', `Not found: Resource not found: ${m[1]} (UserGroup)`);
      return page(req, ids.map((id) => data.users.find((u) => u.id === id)), 1000);
    }
    if (p === '/apps') return page(req, data.apps, 200);
    m = /^\/apps\/([^/]+)\/groups$/.exec(p);
    if (m) {
      const rows = data.appGroups[m[1]];
      if (!rows) return fail(404, 'E0000007', `Not found: Resource not found: ${m[1]} (AppInstance)`);
      return page(req, rows, 200);
    }
    if (p === '/meta/types/user') return { json: data.userTypes };
    if (p === '/logs') {
      const until = req.query.get('until');
      const sinceRaw = req.query.get('since');
      const end = until ? Date.parse(until) : Date.now();
      const since = sinceRaw ? Date.parse(sinceRaw) : end - 7 * DAY;
      if (Number.isNaN(since) || Number.isNaN(end)) return fail(400, 'E0000001', 'Api validation failed: since', [{ errorSummary: 'since: The date format is invalid' }]);
      if (since < Date.now() - 90 * DAY) return fail(400, 'E0000001', 'Api validation failed: since', [{ errorSummary: 'since: Value must be within the last 90 days' }]);
      let rows = data.logs.filter((e) => Date.parse(e.published) >= since && Date.parse(e.published) < end);
      if (req.query.get('sortOrder') === 'DESCENDING') rows = rows.slice().reverse();
      const out = page(req, rows, 1000);
      // A polling request (no until) always has a next link.
      if (!until && !/rel="next"/.test(out.headers.link)) out.headers.link += `, <${ORIGIN}${req.path}?${new URLSearchParams({ ...Object.fromEntries(req.query), after: 'poll' }).toString()}>; rel="next"`;
      return out;
    }
    return fail(404, 'E0000007', `Not found: Resource not found: ${p} (Resource)`);
  };

  return {
    token: TOKEN,
    handler,
    data: () => data,
    reset: build,
    // Two new users, one suspended (last changed in 2024) and one
    // deprovisioned; a new group and a member added to group 7; a new app;
    // five new System Log events.
    advance: () => {
      const now = Date.now();
      data.users.push(user(COUNTS.users, now - 2 * HOUR, 'STAGED'), user(COUNTS.users + 1, now - HOUR, 'ACTIVE'));
      Object.assign(data.users[10], { status: 'SUSPENDED', statusChanged: ts(now - 30 * MINUTE), lastUpdated: ts(now - 30 * MINUTE) });
      Object.assign(data.users[200], { status: 'DEPROVISIONED', statusChanged: ts(now - 20 * MINUTE), lastUpdated: ts(now - 20 * MINUTE) });
      data.members[groupId(0)] = data.members[groupId(0)].filter((id) => id !== userId(200)).concat([userId(COUNTS.users), userId(COUNTS.users + 1)]);
      data.groups.push(group(COUNTS.groups, now - 3 * HOUR, now - 3 * HOUR));
      data.members[groupId(COUNTS.groups)] = [userId(COUNTS.users + 1)];
      data.members[groupId(7)].push(userId(COUNTS.users + 1));
      data.groups[7].lastMembershipUpdated = ts(now - 15 * MINUTE);
      data.apps.push({ ...data.apps[1], id: appId(COUNTS.apps), label: 'New app', lastUpdated: ts(now - HOUR), created: ts(now - HOUR) });
      data.appGroups[appId(COUNTS.apps)] = [{ id: groupId(COUNTS.groups), lastUpdated: ts(now - HOUR), priority: 0, profile: {}, _links: {} }];
      for (let k = 0; k < 5; k += 1) data.logs.push(logEvent(COUNTS.logs + k, now - (5 - k) * MINUTE));
    },
  };
};

module.exports = { createOktaApi, ORIGIN, T0 };
