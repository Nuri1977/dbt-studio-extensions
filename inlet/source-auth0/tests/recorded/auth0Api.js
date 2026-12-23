'use strict';
// Recorded Auth0 Management API (v2) for the tests, written by hand in the
// shape of Auth0's own API reference (auth0.com/docs/api/management/v2);
// NOT captured from a real tenant.
//
// https://<tenant>.us.auth0.com. A Machine to Machine application gets a
// token from POST /oauth/token (a web form with grant_type
// client_credentials, client_id, client_secret and the audience
// https://<tenant>/api/v2/); a wrong secret is refused with 401
// { error: "access_denied", error_description: "Unauthorized" }, and an
// application without a client grant for the Management API with 403. The
// API (/api/v2) takes the token as "Authorization: Bearer"; errors are
// { statusCode, error, message, errorCode }.
//
// Users: GET /users with search_engine=v3 and q (Lucene; here
// updated_at:[<time> TO *], which includes its start, times as
// YYYY-MM-DDTHH:mm:ss in UTC), sort (updated_at:1), page (from 0) and
// per_page (at most 100); a page past the first 1,000 results is refused
// with 400 invalid_paging. Answers are plain arrays.
// Logs: GET /logs?from=<log_id>&take=<n> (at most 100) gives the events
// after that ID in ID order (an empty list at the end); without from it is a
// search (q=date:[<day> TO *], sort=date:1, page, per_page). The tenant keeps
// 30 days of events.
// Clients, connections and organizations (and an organization's members)
// page by checkpoint: take (at most 100) and from, with { <list>, next } and
// next only while more follow. Resource servers and roles page with page
// and per_page (plain arrays); actions with page and per_page as
// { actions, total, page, per_page }. One 429 on the way, with Auth0's
// X-RateLimit-* headers.

const ORIGIN = 'https://rosetta-test.us.auth0.com';
const CLIENT_ID = 'recordedM2mClientId0000000000000';
const CLIENT_SECRET = 'recorded-auth0-client-secret';
const TOKEN = 'recorded-auth0-access-token';
const AUDIENCE = `${ORIGIN}/api/v2/`;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const MINUTE = 60 * 1000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const COUNTS = { users: 2400, logs: 3000, roles: 120, organizations: 130 };

const ts = (t) => new Date(t).toISOString();
const pad = (k, n) => String(k).padStart(n, '0');
const fail = (status, error, message, errorCode, headers) => ({ status, headers, json: { statusCode: status, error, message, ...(errorCode ? { errorCode } : {}) } });
const userId = (k) => (k % 6 === 5 ? `google-oauth2|1${pad(k, 20)}` : `auth0|${pad(k.toString(16), 24)}`);
const orgId = (k) => `org_${pad(k, 16)}`;

const createAuth0Api = () => {
  let data;
  let calls = 0;
  // Log events are laid out back from when this module was loaded: one
  // every 10 minutes, the newest 5 minutes before.
  const NOW = Date.now();

  const user = (k, updated) => {
    const social = k % 6 === 5;
    return {
      user_id: userId(k),
      email: `user${k}@example.com`,
      email_verified: k % 4 !== 0,
      ...(k % 10 === 0 ? { username: `user${k}` } : {}),
      name: `First${k} Last${k}`,
      nickname: `user${k}`,
      given_name: `First${k}`,
      family_name: `Last${k}`,
      picture: `https://s.gravatar.com/avatar/${pad(k, 8)}?s=480&r=pg&d=mp`,
      created_at: ts(updated - 40 * DAY),
      updated_at: ts(updated),
      ...(k % 3 ? { last_login: ts(updated - HOUR), last_ip: `198.51.100.${k % 250}`, logins_count: k % 40 } : { logins_count: 0 }),
      ...(k % 17 === 0 ? { blocked: true } : {}),
      ...(k % 9 === 0 ? { last_password_reset: ts(updated - 2 * DAY) } : {}),
      ...(k % 12 === 0 ? { multifactor: ['guardian'] } : {}),
      identities: [social
        ? { provider: 'google-oauth2', user_id: `1${pad(k, 20)}`, connection: 'google-oauth2', isSocial: true, access_token: `ya29.recorded-idp-token-${k}` }
        : { connection: 'Username-Password-Authentication', provider: 'auth0', user_id: pad(k.toString(16), 24), isSocial: false }],
      app_metadata: k % 5 === 0 ? { plan: 'pro', roles: ['admin'] } : {},
      user_metadata: k % 7 === 0 ? { theme: 'dark', locale: 'mk' } : {},
    };
  };

  // Log IDs grow with time: 900, the time to the millisecond, a sequence.
  const logId = (k, at) => `900${new Date(at).toISOString().replace(/\D/g, '').slice(0, 17)}${pad(k, 36)}`;
  const logEvent = (k, at) => ({
    date: ts(at),
    type: ['s', 'f', 'seacft', 'ss', 'fp'][k % 5],
    description: ['', 'Wrong email or password.', 'Client Credentials for Access Token', '', 'Wrong password'][k % 5],
    connection: k % 5 === 2 ? '' : 'Username-Password-Authentication',
    connection_id: k % 5 === 2 ? '' : 'con_0000000000000001',
    client_id: k % 5 === 2 ? CLIENT_ID : 'spaClient0000000000000000000001',
    client_name: k % 5 === 2 ? 'Rosetta Inlet' : 'Acme Web',
    ip: `203.0.113.${k % 250}`,
    hostname: 'rosetta-test.us.auth0.com',
    user_id: k % 5 === 2 ? '' : userId(k % 2400),
    user_name: k % 5 === 2 ? '' : `user${k % 2400}@example.com`,
    ...(k % 5 === 2 ? { audience: AUDIENCE, scope: 'read:users read:logs' } : { strategy: 'auth0', strategy_type: 'database' }),
    log_id: logId(k, at),
    isMobile: k % 11 === 0,
    user_agent: 'Chrome 131.0.0 / Mac OS X 14.6.1',
    details: k % 5 === 1 ? { error: { message: 'Wrong email or password.' } } : { prompts: [], completedAt: at },
    location_info: { country_code: k % 3 ? 'MK' : 'DE', country_code3: k % 3 ? 'MKD' : 'DEU', country_name: k % 3 ? 'North Macedonia' : 'Germany', city_name: k % 3 ? 'Skopje' : 'Berlin', latitude: 42.0, longitude: 21.4, time_zone: 'Europe/Skopje', continent_code: 'EU' },
    security_context: { ja3: `ja3-${k % 7}`, ja4: `ja4-${k % 7}` },
  });

  const build = () => {
    // Users: the first 200 last changed in 2024, then one every 2 hours
    // (with milliseconds; every 50th shares its second with the one after).
    const users = Array.from({ length: COUNTS.users }, (_, k) => {
      if (k < 200) return user(k, T0 - (210 - k) * DAY);
      const base = T0 + (k - 200) * 2 * HOUR + 123;
      return user(k, k % 50 === 1 ? base - 2 * HOUR + 400 : base);
    });
    const logs = Array.from({ length: COUNTS.logs }, (_, k) => logEvent(k, NOW - ((COUNTS.logs - 1 - k) * 10 + 5) * MINUTE));
    const clients = [
      { tenant: 'rosetta-test', global: true, callbacks: [], is_first_party: true, name: 'All Applications', client_id: 'globalClient000000000000000000000', client_secret: 'secret-global', signing_keys: [{ cert: '-----BEGIN CERTIFICATE-----' }] },
      ...Array.from({ length: 6 }, (_, k) => ({
        tenant: 'rosetta-test',
        global: false,
        is_first_party: true,
        name: k === 0 ? 'Rosetta Inlet' : `App ${k}`,
        description: k % 2 ? `Application ${k}` : '',
        client_id: k === 0 ? CLIENT_ID : `appClient${pad(k, 23)}`,
        client_secret: `secret-${k}`,
        app_type: ['non_interactive', 'spa', 'regular_web', 'native', 'spa', 'regular_web'][k],
        oidc_conformant: true,
        sso_disabled: false,
        cross_origin_authentication: k === 1,
        token_endpoint_auth_method: k === 1 || k === 4 ? 'none' : 'client_secret_post',
        callbacks: k ? [`https://app${k}.example.com/callback`] : [],
        allowed_origins: [],
        web_origins: k === 1 ? ['https://app1.example.com'] : [],
        allowed_logout_urls: k ? [`https://app${k}.example.com`] : [],
        grant_types: k === 0 ? ['client_credentials'] : ['authorization_code', 'implicit', 'refresh_token'],
        jwt_configuration: { alg: 'RS256', lifetime_in_seconds: 36000, secret_encoded: false },
        refresh_token: { rotation_type: 'non-rotating', expiration_type: 'non-expiring', leeway: 0, token_lifetime: 2592000 },
        organization_usage: k === 2 ? 'allow' : 'deny',
        client_metadata: k === 2 ? { team: 'web' } : {},
        signing_keys: [{ cert: '-----BEGIN CERTIFICATE-----' }],
      })),
    ];
    const connections = [
      { id: 'con_0000000000000001', name: 'Username-Password-Authentication', display_name: 'Username-Password-Authentication', strategy: 'auth0', is_domain_connection: false, realms: ['Username-Password-Authentication'], options: { passwordPolicy: 'good', brute_force_protection: true } },
      { id: 'con_0000000000000002', name: 'google-oauth2', strategy: 'google-oauth2', is_domain_connection: false, realms: ['google-oauth2'], options: { client_id: 'google-client', client_secret: 'google-secret', email: true, profile: true } },
      { id: 'con_0000000000000003', name: 'acme-saml', display_name: 'Acme SSO', strategy: 'samlp', is_domain_connection: false, show_as_button: true, realms: ['acme-saml'], metadata: { owner: 'it' }, options: { signingCert: 'MIIC...' } },
      { id: 'con_0000000000000004', name: 'email', strategy: 'email', is_domain_connection: false, realms: ['email'], options: { totp: { length: 6 } } },
    ];
    const resourceServers = [
      { id: 'rs_0000000000000001', name: 'Auth0 Management API', identifier: AUDIENCE, is_system: true, signing_alg: 'RS256', allow_offline_access: false, skip_consent_for_verifiable_first_party_clients: false, token_lifetime: 86400, token_lifetime_for_web: 7200, scopes: [{ value: 'read:users', description: 'Read Users' }] },
      { id: 'rs_0000000000000002', name: 'Acme API', identifier: 'https://api.acme.example', is_system: false, signing_alg: 'RS256', signing_secret: 'rs-secret', allow_offline_access: true, skip_consent_for_verifiable_first_party_clients: true, token_lifetime: 86400, token_lifetime_for_web: 7200, enforce_policies: true, token_dialect: 'access_token_authz', scopes: [{ value: 'read:orders', description: 'Read orders' }, { value: 'write:orders', description: 'Write orders' }] },
      { id: 'rs_0000000000000003', name: 'Reports API', identifier: 'https://reports.acme.example', is_system: false, signing_alg: 'HS256', signing_secret: 'rs-secret-2', allow_offline_access: false, skip_consent_for_verifiable_first_party_clients: true, token_lifetime: 3600, token_lifetime_for_web: 3600, scopes: [] },
    ];
    const roles = Array.from({ length: COUNTS.roles }, (_, k) => ({ id: `rol_${pad(k, 16)}`, name: k === 0 ? 'Admin' : `Role ${k}`, description: k % 3 ? `People of role ${k}` : '' }));
    const organizations = Array.from({ length: COUNTS.organizations }, (_, k) => ({
      id: orgId(k),
      name: `org-${k}`,
      display_name: `Organization ${k}`,
      ...(k % 4 === 0 ? { branding: { logo_url: `https://cdn.example.com/org${k}.png`, colors: { primary: '#0059d6', page_background: '#000000' } } } : {}),
      metadata: k % 2 ? { tier: 'gold' } : {},
    }));
    const members = {};
    organizations.forEach((o, k) => {
      const count = k === 0 ? 150 : k % 5;
      members[o.id] = Array.from({ length: count }, (_, j) => {
        const u = users[(k * 7 + j * 13) % users.length];
        return { user_id: u.user_id, email: u.email, picture: u.picture, name: u.name };
      });
    });
    const actions = Array.from({ length: 6 }, (_, k) => ({
      id: `910b1053-577f-4d81-a8c8-${pad(k, 12)}`,
      name: `Action ${k}`,
      supported_triggers: [{ id: ['post-login', 'credentials-exchange', 'pre-user-registration', 'post-login', 'post-change-password', 'post-login'][k], version: k === 1 ? 'v2' : 'v3' }],
      all_changes_deployed: k !== 4,
      created_at: ts(T0 + k * DAY),
      updated_at: ts(T0 + k * 2 * DAY),
      code: `exports.onExecutePostLogin = async (event, api) => {};`,
      dependencies: k % 2 ? [{ name: 'lodash', version: '4.17.21' }] : [],
      runtime: 'node22',
      status: k === 4 ? 'failed' : 'built',
      secrets: k === 0 ? [{ name: 'SLACK_WEBHOOK', updated_at: ts(T0) }, { name: 'API_KEY', updated_at: ts(T0) }] : [],
      ...(k !== 4 ? { deployed_version: { id: `ver_${k}`, number: k + 1, deployed: true, status: 'built' } } : {}),
      built_at: ts(T0 + k * 2 * DAY + MINUTE),
    }));
    data = { users, logs, clients, connections, resourceServers, roles, organizations, members, actions };
  };
  build();

  // Checkpoint paging: { [key]: rows, next } with an opaque next.
  const checkpoint = (req, key, rows) => {
    const take = req.query.has('take') ? Number(req.query.get('take')) : 50;
    if (!(take >= 1 && take <= 100)) return fail(400, 'Bad Request', 'Query validation error: \'take\' must be between 1 and 100.', 'invalid_query_string');
    const from = req.query.get('from');
    const offset = from ? Number(Buffer.from(from, 'base64url').toString().slice(1)) : 0;
    const out = { [key]: rows.slice(offset, offset + take) };
    if (offset + take < rows.length) out.next = Buffer.from(`c${offset + take}`).toString('base64url');
    return { json: out };
  };

  // page and per_page paging (page from 0).
  const pageOf = (req, rows) => {
    const perPage = req.query.has('per_page') ? Number(req.query.get('per_page')) : 50;
    if (!(perPage >= 1 && perPage <= 100)) return { error: fail(400, 'Bad Request', 'Query validation error: \'per_page\' must be between 1 and 100.', 'invalid_query_string') };
    const page = Number(req.query.get('page') || 0);
    return { rows: rows.slice(page * perPage, page * perPage + perPage), page, perPage };
  };

  // q=updated_at:[YYYY-MM-DDTHH:mm:ss TO *] or date:[YYYY-MM-DD TO *]
  const parseRange = (q, field) => {
    const m = new RegExp(`^${field}:\\[(\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}:\\d{2})?) TO \\*\\]$`).exec(q || '');
    return m ? Date.parse(`${m[1].length === 10 ? `${m[1]}T00:00:00` : m[1]}Z`) : null;
  };

  const handler = (req) => {
    if (req.path === '/oauth/token') {
      const body = req.body || {};
      if (req.method !== 'POST' || body.grant_type !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'Grant type not allowed.' } };
      if (body.client_id !== CLIENT_ID || body.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'access_denied', error_description: 'Unauthorized' } };
      if (body.audience !== AUDIENCE) return { status: 403, json: { error: 'access_denied', error_description: `Client is not authorized to access "${body.audience}". You need to create a "client-grant" associated to this API. See: https://auth0.com/docs/api/v2#!/Client_Grants/post_client_grants` } };
      return { json: { access_token: TOKEN, token_type: 'Bearer', expires_in: 86400, scope: 'read:users read:logs read:clients read:connections read:resource_servers read:roles read:organizations read:organization_members read:actions' } };
    }
    if (!req.path.startsWith('/api/v2/')) return fail(404, 'Not Found', 'Not Found');
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'Unauthorized', 'Invalid token', 'invalid_token');
    calls += 1;
    if (calls === 6) return fail(429, 'Too Many Requests', 'Global limit has been reached', 'too_many_requests', { 'x-ratelimit-limit': '10', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 1) });
    if (req.method !== 'GET') return fail(405, 'Method Not Allowed', 'Method not allowed');
    const p = req.path.replace(/^\/api\/v2/, '');
    if (p === '/users') {
      if (req.query.get('search_engine') !== 'v3') return fail(400, 'Bad Request', 'You are not allowed to use search_engine=v2. Use search_engine=v3 instead.', 'operation_not_supported');
      let rows = data.users;
      if (req.query.get('q')) {
        const from = parseRange(req.query.get('q'), 'updated_at');
        if (from === null) return fail(400, 'Bad Request', 'Query validation error: \'q\' is not a valid query.', 'invalid_query_string');
        rows = rows.filter((u) => Date.parse(u.updated_at) >= from);
      }
      if (req.query.get('sort') === 'updated_at:1') rows = rows.slice().sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.user_id.localeCompare(b.user_id));
      const out = pageOf(req, rows);
      if (out.error) return out.error;
      if ((out.page + 1) * out.perPage > 1000) return fail(400, 'Bad Request', 'You can only page through the first 1000 records.', 'invalid_paging');
      const fields = req.query.get('fields');
      return { json: fields && req.query.get('include_fields') === 'true' ? out.rows.map((u) => Object.fromEntries(fields.split(',').map((f) => [f, u[f]]))) : out.rows };
    }
    if (p === '/logs') {
      const kept = data.logs.filter((e) => Date.parse(e.date) >= Date.now() - 30 * DAY);
      if (req.query.has('from')) {
        const take = req.query.has('take') ? Number(req.query.get('take')) : 50;
        if (!(take >= 1 && take <= 100)) return fail(400, 'Bad Request', 'Query validation error: \'take\' must be between 1 and 100.', 'invalid_query_string');
        const from = req.query.get('from');
        return { json: kept.filter((e) => e.log_id > from).slice(0, take) };
      }
      let rows = kept;
      if (req.query.get('q')) {
        const from = parseRange(req.query.get('q'), 'date');
        if (from === null) return fail(400, 'Bad Request', 'Query validation error: \'q\' is not a valid query.', 'invalid_query_string');
        rows = rows.filter((e) => Date.parse(e.date) >= from);
      }
      rows = rows.slice().sort((a, b) => (req.query.get('sort') === 'date:1' ? 1 : -1) * a.date.localeCompare(b.date));
      const out = pageOf(req, rows);
      if (out.error) return out.error;
      if ((out.page + 1) * out.perPage > 1000) return fail(400, 'Bad Request', 'You can only page through the first 1000 records.', 'invalid_paging');
      return { json: out.rows };
    }
    if (p === '/clients') return checkpoint(req, 'clients', data.clients);
    if (p === '/connections') return checkpoint(req, 'connections', data.connections);
    if (p === '/organizations') return checkpoint(req, 'organizations', data.organizations);
    const m = /^\/organizations\/([^/]+)\/members$/.exec(p);
    if (m) {
      const rows = data.members[m[1]];
      if (!rows) return fail(404, 'Not Found', 'No organization found by that id or name', 'inexistent_organization');
      return checkpoint(req, 'members', rows);
    }
    if (p === '/resource-servers' || p === '/roles') {
      const out = pageOf(req, p === '/roles' ? data.roles : data.resourceServers);
      return out.error || { json: out.rows };
    }
    if (p === '/actions/actions') {
      const out = pageOf(req, data.actions);
      return out.error || { json: { total: data.actions.length, page: out.page, per_page: out.perPage, actions: out.rows } };
    }
    return fail(404, 'Not Found', 'Not Found');
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    handler,
    data: () => data,
    reset: build,
    // Three new users, a 2024 user and a recent one changed (one blocked);
    // five new log events; a new organization with two members, and a
    // member added to organization 1; a new role.
    advance: () => {
      const now = Date.now();
      for (let j = 0; j < 3; j += 1) data.users.push(user(COUNTS.users + j, now - (3 - j) * HOUR));
      Object.assign(data.users[10], { name: 'Changed Ten', updated_at: ts(now - 30 * MINUTE) });
      Object.assign(data.users[2000], { blocked: true, updated_at: ts(now - 20 * MINUTE) });
      for (let k = 0; k < 5; k += 1) data.logs.push(logEvent(COUNTS.logs + k, now - (5 - k) * 30 * 1000));
      data.organizations.push({ id: orgId(COUNTS.organizations), name: 'org-new', display_name: 'New organization', metadata: {} });
      data.members[orgId(COUNTS.organizations)] = data.users.slice(-2).map((u) => ({ user_id: u.user_id, email: u.email, picture: u.picture, name: u.name }));
      data.members[orgId(1)].push({ user_id: data.users[5].user_id, email: data.users[5].email, picture: data.users[5].picture, name: data.users[5].name });
      data.roles.push({ id: `rol_${pad(COUNTS.roles, 16)}`, name: 'Auditor', description: 'Reads logs' });
    },
  };
};

module.exports = { createAuth0Api, ORIGIN, AUDIENCE, T0 };
