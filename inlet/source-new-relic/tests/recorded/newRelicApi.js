'use strict';
// Recorded New Relic NerdGraph API for the tests: SAMPLE DATA WRITTEN BY
// HAND in the response shape of New Relic's own NerdGraph documentation
// (docs.newrelic.com: NerdGraph introduction, entity search, alert policies,
// NRQL conditions, issues and incidents, user management tutorials) and the
// types of New Relic's own Go client; it was not captured from a real
// account. Served the way NerdGraph answers: POST /graphql with a query and
// variables, a user key in the API-Key header, errors inside HTTP 200
// answers, cursor paging with nextCursor (entity search 200 to a page, users
// 500), issues and incidents read for a timeWindow of epoch milliseconds,
// and one 429. The account has entities (some dashboards and synthetic
// monitors among them), alert policies and NRQL conditions, issues and
// incidents, and an organization with two authentication domains and their
// users. The test server reads only the parts of each query it needs.
//
// Which issues a timeWindow selects is not stated in the docs; this server
// returns the ones that were open at some point in the window (created
// before its end, last changed after its start).

const KEY = 'NRAK-sample-key-for-tests';
const ACCOUNT = 1234567;
const HOUR = 3600000;
const iso = (ms) => new Date(ms).toISOString();
const guid = (kind, n) => Buffer.from(`${ACCOUNT}|${kind}|${n}`).toString('base64').replace(/=+$/, '');
const cursorOf = (n) => Buffer.from(`next:${n}`).toString('base64');
const offsetOf = (c) => (c ? Number(Buffer.from(c, 'base64').toString().slice(5)) : 0);
const page = (rows, cursor, size) => {
  const from = offsetOf(cursor);
  const slice = rows.slice(from, from + size);
  return { slice, nextCursor: from + size < rows.length ? cursorOf(from + size) : null };
};

// start: the start date of the test config (ms); the sample data is laid out after it.
const createNewRelicApi = ({ start }) => {
  const S = start;
  let calls = 0;
  const accounts = [{ id: ACCOUNT, name: 'Rosetta Production' }, { id: 7654321, name: 'Rosetta Staging' }];
  const domains = ['APM', 'INFRA', 'BROWSER', 'MOBILE', 'EXT'];
  const types = { APM: 'APPLICATION', INFRA: 'HOST', BROWSER: 'APPLICATION', MOBILE: 'APPLICATION', EXT: 'SERVICE_LEVEL' };
  const tags = (k) => [{ key: 'environment', values: [k % 3 ? 'production' : 'staging'] }, { key: 'team', values: ['data', 'platform'] }];
  const entities = [];
  for (let k = 0; k < 300; k += 1) {
    const domain = domains[k % 5];
    entities.push({ guid: guid(domain, k), name: `service-${k}`, entityType: `${domain}_${types[domain]}_ENTITY`, domain, type: types[domain], accountId: ACCOUNT, reporting: k % 7 !== 0, alertSeverity: ['NOT_ALERTING', 'WARNING', 'CRITICAL', 'NOT_CONFIGURED'][k % 4], permalink: `https://one.newrelic.com/redirect/entity/${guid(domain, k)}`, indexedAt: S - 2 * HOUR, lastReportingChangeAt: String(S - 30 * HOUR), tags: tags(k) });
  }
  // 30 dashboards, 10 of them with a second page (a page is an entity of its own).
  for (let k = 0; k < 40; k += 1) {
    const isPage = k >= 30;
    entities.push({ guid: guid('VIZ', k), name: isPage ? `Dashboard ${k - 30} / Page 2` : `Dashboard ${k}`, entityType: 'DASHBOARD_ENTITY', domain: 'VIZ', type: 'DASHBOARD', accountId: ACCOUNT, reporting: true, alertSeverity: null, permalink: `https://one.newrelic.com/redirect/entity/${guid('VIZ', k)}`, indexedAt: S, lastReportingChangeAt: null, tags: [{ key: 'accountId', values: [String(ACCOUNT)] }], dashboardParentGuid: isPage ? guid('VIZ', k - 30) : null, permissions: ['PUBLIC_READ_WRITE', 'PUBLIC_READ_ONLY', 'PRIVATE'][k % 3], createdAt: iso(S - (100 - k) * 24 * HOUR), updatedAt: iso(S - k * HOUR), owner: { email: `user${k % 20}@example.com`, userId: 1000 + (k % 20) } });
  }
  const monitorTypes = ['SIMPLE', 'BROWSER', 'SCRIPT_API', 'SCRIPT_BROWSER', 'CERT_CHECK'];
  for (let k = 0; k < 25; k += 1) {
    entities.push({ guid: guid('SYNTH', k), name: `Monitor ${k}`, entityType: 'SYNTHETIC_MONITOR_ENTITY', domain: 'SYNTH', type: 'MONITOR', accountId: ACCOUNT, reporting: true, alertSeverity: k === 3 ? 'CRITICAL' : 'NOT_ALERTING', permalink: `https://one.newrelic.com/redirect/entity/${guid('SYNTH', k)}`, indexedAt: S, lastReportingChangeAt: null, tags: tags(k), monitorId: `0000aaaa-bbbb-4ccc-8ddd-${String(k).padStart(12, '0')}`, monitorType: monitorTypes[k % 5], monitoredUrl: k % 5 === 2 ? null : `https://www.example.com/page-${k}`, period: [1, 5, 10, 15, 60][k % 5], monitorSummary: { status: k === 3 ? 'FAILED' : 'SUCCESS', successRate: k === 3 ? 0.5 : 1, locationsFailing: k === 3 ? 2 : 0, locationsRunning: 4 } });
  }
  // Entities of the other account, which the account filter leaves out.
  for (let k = 0; k < 20; k += 1) entities.push({ guid: guid('OTHER', k), name: `staging-${k}`, entityType: 'APM_APPLICATION_ENTITY', domain: 'APM', type: 'APPLICATION', accountId: 7654321, reporting: true, alertSeverity: 'NOT_ALERTING', permalink: null, indexedAt: S, lastReportingChangeAt: null, tags: [] });

  const policies = Array.from({ length: 130 }, (_, k) => ({ id: String(30000 + k), name: `Policy ${k}`, incidentPreference: ['PER_POLICY', 'PER_CONDITION', 'PER_CONDITION_AND_TARGET'][k % 3], accountId: ACCOUNT, entityGuid: guid('POLICY', k) }));
  const conditions = Array.from({ length: 260 }, (_, k) => ({ id: String(500000 + k), name: `Condition ${k}`, enabled: k % 9 !== 0, policyId: policies[k % 130].id, type: ['STATIC', 'BASELINE'][k % 2], description: k % 5 ? null : 'Pages the on-call engineer', runbookUrl: k % 4 ? null : 'https://wiki.example.com/runbook', entityGuid: guid('COND', k), violationTimeLimitSeconds: 86400, nrql: { query: `SELECT average(duration) FROM Transaction WHERE appName = 'service-${k % 300}'` }, signal: { aggregationWindow: 60, aggregationMethod: 'EVENT_FLOW', aggregationDelay: 120, aggregationTimer: null, fillOption: 'NONE', fillValue: null }, terms: [{ operator: 'ABOVE', priority: 'CRITICAL', threshold: 13, thresholdDuration: 180, thresholdOccurrences: 'ALL' }] }));

  // Issues: 100 opened after the start date (one every 2 hours), and 10
  // older ones, 3 of which changed after the start date.
  const issue = (k, created, updated, closed) => ({ issueId: `9e0b6a1c-0000-4000-8000-${String(k).padStart(12, '0')}`, title: [`Web throughput < 50 for at least 5 minutes on 'service-${k % 300}'`], description: [`Condition ${k % 260}`], priority: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'][k % 4], state: closed ? 'CLOSED' : k % 3 ? 'ACTIVATED' : 'CREATED', sources: ['newrelic'], origins: ['Newrelic Alert'], entityGuids: [guid('APM', k % 300)], entityNames: [`service-${k % 300}`], entityTypes: ['APPLICATION'], accountIds: [ACCOUNT], incidentIds: [`inc-${k}`], totalIncidents: 1 + (k % 3), isCorrelated: k % 10 === 0, isIdle: false, createdAt: created, updatedAt: updated, activatedAt: created + 60000, acknowledgedAt: k % 6 === 0 ? created + 10 * 60000 : null, acknowledgedBy: k % 6 === 0 ? 'user1@example.com' : null, closedAt: closed || null, closedBy: closed ? 'system' : null });
  const issues = [];
  for (let k = 0; k < 100; k += 1) {
    const created = S + HOUR + k * 2 * HOUR;
    const closed = k % 4 === 0 ? created + (k % 5) * HOUR : null;
    issues.push(issue(k, created, created + (k % 5) * HOUR, closed));
  }
  for (let k = 100; k < 110; k += 1) {
    const created = S - (k - 98) * 24 * HOUR;
    const changedLate = k < 103;
    issues.push(issue(k, created, changedLate ? S + 2 * HOUR : created + HOUR, changedLate ? null : created + HOUR));
  }
  // createdAt sometimes comes as text in the docs' examples.
  issues[5].createdAt = String(issues[5].createdAt);

  // Incidents: 60 opened after the start date (one every 3 hours), 5 older and closed.
  const incident = (k, created, updated, closed) => ({ __typename: 'AiIssuesNewRelicIncident', incidentId: `inc-${k}`, title: `Condition ${k % 260} breached on 'service-${k % 300}'`, description: null, priority: ['CRITICAL', 'HIGH'][k % 2], state: closed ? 'CLOSED' : 'CREATED', entityGuids: guid('APM', k % 300), entityNames: `service-${k % 300}`, entityTypes: 'APPLICATION', accountIds: [ACCOUNT], createdAt: created, updatedAt: updated, closedAt: closed || null, policyIds: [policies[k % 130].id], conditionFamilyId: 500000 + (k % 260) });
  const incidents = [];
  for (let k = 0; k < 60; k += 1) {
    const created = S + HOUR / 2 + k * 3 * HOUR;
    const closed = k % 3 === 0 ? created + 2 * HOUR : null;
    incidents.push(incident(k, created, closed || created, closed));
  }
  for (let k = 60; k < 65; k += 1) incidents.push(incident(k, S - 5 * 24 * HOUR, S - 5 * 24 * HOUR + HOUR, S - 5 * 24 * HOUR + HOUR));

  const authDomains = [{ id: 'a1b2c3d4-0000-4000-8000-000000000001', name: 'Default', provisioningType: 'MANUAL' }, { id: 'a1b2c3d4-0000-4000-8000-000000000002', name: 'Okta SSO', provisioningType: 'SCIM' }];
  const user = (k, d) => ({ id: String(1000 + k), name: `User ${k}`, email: `user${k}@example.com`, emailVerificationState: k % 11 ? 'VERIFIED' : 'PENDING', pendingUpgradeRequest: k === 7 ? { requestedUserType: { displayName: 'Full platform' } } : null, lastActive: k % 13 ? iso(S - k * HOUR) : null, timeZone: 'Europe/Skopje', type: { id: ['0', '1', '2'][k % 3], displayName: ['Basic', 'Core', 'Full platform'][k % 3] }, groups: { groups: [{ id: `g-${d}-${k % 4}`, displayName: ['Admin', 'User', 'Read only', 'Data team'][k % 4] }] } });
  const users = { [authDomains[0].id]: Array.from({ length: 520 }, (_, k) => user(k, 0)), [authDomains[1].id]: Array.from({ length: 15 }, (_, k) => user(600 + k, 1)) };

  const gqlError = (message, errorClass, data = null) => ({ json: { data, errors: [{ message, extensions: { errorClass } }] } });
  const accountOf = (variables) => (variables.accountId === ACCOUNT ? {} : null);

  const handler = (req) => {
    if (req.method !== 'POST' || req.path !== '/graphql') return { status: 404, json: { errors: [{ message: 'Not found' }] } };
    if (req.headers['api-key'] !== KEY) return gqlError('Invalid API key', 'UNAUTHORIZED');
    calls += 1;
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ message: 'Too many requests' }] } };
    const { query = '', variables = {} } = req.body || {};
    const cursor = variables.cursor || null;
    if (/actor \{ user \{/.test(query)) {
      if (!accountOf(variables)) return gqlError(`Account ${variables.accountId} not found or access denied`, 'ACCESS_DENIED', { actor: { user: { name: 'User 1', email: 'user1@example.com' }, account: null } });
      return { json: { data: { actor: { user: { name: 'User 1', email: 'user1@example.com' }, account: { id: ACCOUNT, name: accounts[0].name } } } } };
    }
    if (/actor \{ accounts \{/.test(query)) return { json: { data: { actor: { accounts } } } };
    if (/entitySearch \(query: \$query\)/.test(query)) {
      const q = variables.query || '';
      const acc = /accountId = (\d+)/.exec(q);
      const type = /type = '(\w+)'/.exec(q);
      const domain = /domain = '(\w+)'/.exec(q);
      const rows = entities.filter((e) => (!acc || e.accountId === Number(acc[1])) && (!type || e.type === type[1]) && (!domain || e.domain === domain[1]));
      const { slice, nextCursor } = page(rows, cursor, 200);
      // Fields of an entity type's fragment come only when the query asks for them.
      const shaped = slice.map((e) => {
        const out = { guid: e.guid, name: e.name, accountId: e.accountId, entityType: e.entityType, domain: e.domain, type: e.type, reporting: e.reporting, alertSeverity: e.alertSeverity, permalink: e.permalink, indexedAt: e.indexedAt, lastReportingChangeAt: e.lastReportingChangeAt, tags: e.tags };
        if (e.type === 'DASHBOARD' && /DashboardEntityOutline/.test(query)) Object.assign(out, { dashboardParentGuid: e.dashboardParentGuid, permissions: e.permissions, createdAt: e.createdAt, updatedAt: e.updatedAt, owner: e.owner });
        if (e.type === 'MONITOR' && /SyntheticMonitorEntityOutline/.test(query)) Object.assign(out, { monitorId: e.monitorId, monitorType: e.monitorType, monitoredUrl: e.monitoredUrl, period: e.period, monitorSummary: e.monitorSummary });
        return out;
      });
      return { json: { data: { actor: { entitySearch: { results: { nextCursor, entities: shaped } } } } } };
    }
    if (/alerts \{ (policiesSearch|nrqlConditionsSearch)/.test(query)) {
      if (!accountOf(variables)) return gqlError('Access denied', 'ACCESS_DENIED', { actor: { account: null } });
      const policiesWanted = /policiesSearch/.test(query);
      const rows = policiesWanted ? policies : conditions;
      const { slice, nextCursor } = page(rows, cursor, 100);
      const result = policiesWanted ? { policiesSearch: { nextCursor, totalCount: rows.length, policies: slice } } : { nrqlConditionsSearch: { nextCursor, totalCount: rows.length, nrqlConditions: slice } };
      return { json: { data: { actor: { account: { alerts: result } } } } };
    }
    const ai = /aiIssues \{ (issues|incidents) \(cursor: \$cursor, timeWindow: \{ startTime: (\d+), endTime: (\d+) \}\)/.exec(query);
    if (/aiIssues/.test(query)) {
      if (req.headers['nerd-graph-unsafe-experimental-opt-in'] !== 'AiIssues') return gqlError("You must opt in to using experimental schemas by passing the 'nerd-graph-unsafe-experimental-opt-in: AiIssues' header.", 'ACCESS_DENIED', { actor: { account: { aiIssues: null } } });
      if (!ai) return gqlError('Expected a timeWindow', 'BAD_USER_INPUT');
      const [, what, from, to] = ai;
      const t = (v) => Number(v);
      const all = what === 'issues' ? issues : incidents;
      const rows = all.filter((r) => t(r.createdAt) < Number(to) && t(r.updatedAt) >= Number(from)).sort((a, b) => t(b.createdAt) - t(a.createdAt));
      const { slice, nextCursor } = page(rows, cursor, 50);
      return { json: { data: { actor: { account: { aiIssues: { [what]: { nextCursor, [what]: slice } } } } } } };
    }
    if (/authenticationDomains \(cursor: \$cursor\)/.test(query)) return { json: { data: { actor: { organization: { userManagement: { authenticationDomains: { nextCursor: null, totalCount: authDomains.length, authenticationDomains: authDomains } } } } } } };
    if (/authenticationDomains \(id: \$domain\)/.test(query)) {
      const ids = Array.isArray(variables.domain) ? variables.domain : [variables.domain];
      const found = authDomains.filter((d) => ids.includes(d.id)).map((d) => {
        const { slice, nextCursor } = page(users[d.id], cursor, 500);
        return { id: d.id, users: { nextCursor, totalCount: users[d.id].length, users: slice } };
      });
      return { json: { data: { actor: { organization: { userManagement: { authenticationDomains: { authenticationDomains: found } } } } } } };
    }
    return gqlError('Cannot query this field on type "Actor"', 'GRAPHQL_VALIDATION_FAILED');
  };

  return {
    key: KEY,
    account: ACCOUNT,
    handler,
    // 4 new issues, 2 older issues closed, 3 new incidents and an incident
    // closed, a new policy, a new user.
    advance: () => {
      const now = Date.now() - 300000;
      for (let k = 0; k < 4; k += 1) issues.push(issue(200 + k, now + k * 1000, now + k * 1000, null));
      for (const k of [10, 11]) Object.assign(issues[k], { state: 'CLOSED', closedAt: now + 5000, closedBy: 'user2@example.com', updatedAt: now + 5000 + k });
      for (let k = 0; k < 3; k += 1) incidents.push(incident(200 + k, now + 20000 + k, now + 20000 + k, null));
      Object.assign(incidents[1], { state: 'CLOSED', closedAt: now + 30000, updatedAt: now + 30000 });
      policies.push({ id: '39999', name: 'Policy new', incidentPreference: 'PER_POLICY', accountId: ACCOUNT, entityGuid: guid('POLICY', 999) });
      users[authDomains[1].id].push(user(700, 1));
    },
  };
};

module.exports = { createNewRelicApi, KEY, ACCOUNT };
