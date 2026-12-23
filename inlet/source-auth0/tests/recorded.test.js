'use strict';
// End to end against recorded Auth0 responses (tests/recorded/auth0Api.js,
// written by hand from Auth0's Management API reference, not captured from a
// real tenant): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new and changed
// data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAuth0Api, ORIGIN, AUDIENCE } = require('./recorded/auth0Api');
const connector = require('../main');

const api = createAuth0Api();
// The tenant address, pasted as it is.
const config = { domain: 'https://rosetta-test.us.auth0.com/', client_id: api.clientId, client_secret: api.clientSecret, start_date: '2025-01-01', lookback_minutes: 10 };

runRecordedApiSuite({
  name: 'Auth0',
  type: 'source-auth0',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /Auth0 refused the sign-in|The sign-in was refused \(401\): Unauthorized/,
  streams: ['users', 'logs', 'clients', 'connections', 'resource_servers', 'roles', 'organizations', 'organization_members', 'actions'],
  // Users changed after the start date (200 were last changed in 2024),
  // read in windows of at most 1,000 (Auth0's search limit); every log event
  // the tenant keeps (its oldest found by search, the rest by checkpoint);
  // the rest whole (130 organizations and 150 members of organization 0 over
  // two checkpoint pages, 120 roles over two pages).
  first: { users: 2200, logs: 3000, clients: 7, connections: 4, resource_servers: 3, roles: 120, organizations: 130, organization_members: 410, actions: 6 },
  // Users: the one at the saved cursor (within the 10 minutes read again),
  // three new and two changed (one last changed in 2024); five new log
  // events after the saved log ID; the full refresh streams again (a new
  // role, organization and three members).
  second: { users: 6, logs: 5, clients: 7, connections: 4, resource_servers: 3, roles: 121, organizations: 131, organization_members: 413, actions: 6 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.users'), 2204, 'user 10 was last changed in 2024 and arrives when changed');
    assert.equal((await warehouse("SELECT name FROM raw.users WHERE email = 'user10@example.com'"))[0].name, 'Changed Ten');
    assert.equal((await warehouse("SELECT blocked FROM raw.users WHERE email = 'user2000@example.com'"))[0].blocked, true);
    const [u] = await warehouse("SELECT user_id, connection, provider, json_extract_string(identities, '$[0].access_token') AS idp_token, app_metadata->>'plan' AS plan, typeof(updated_at) AS ty FROM raw.users WHERE email = 'user1205@example.com'");
    assert.deepEqual(u, { user_id: 'google-oauth2|100000000000000001205', connection: 'google-oauth2', provider: 'google-oauth2', idp_token: null, plan: 'pro', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE identities::VARCHAR LIKE '%access_token%'"), 0, 'identity provider tokens are left out');
    assert.equal(await n('SELECT count(*) AS n FROM raw.logs'), 3005);
    const [e] = await warehouse("SELECT type, client_name, country_code, audience, is_mobile FROM raw.logs WHERE description = 'Client Credentials for Access Token' ORDER BY date LIMIT 1");
    assert.deepEqual(e, { type: 'seacft', client_name: 'Rosetta Inlet', country_code: 'MK', audience: AUDIENCE, is_mobile: false });
    const clientColumns = (await warehouse("SELECT column_name FROM information_schema.columns WHERE table_schema = 'raw' AND table_name = 'clients'")).map((r) => r.column_name);
    assert.ok(!clientColumns.includes('client_secret') && !clientColumns.includes('signing_keys'), 'client secrets and keys are left out');
    const connectionColumns = (await warehouse("SELECT column_name FROM information_schema.columns WHERE table_schema = 'raw' AND table_name = 'connections'")).map((r) => r.column_name);
    assert.ok(!connectionColumns.includes('options'), 'connection options (which can hold secrets) are left out');
    assert.equal((await warehouse("SELECT app_type FROM raw.clients WHERE name = 'App 2'"))[0].app_type, 'regular_web');
    assert.equal(await n("SELECT count(*) AS n FROM raw.organization_members WHERE organization_id = 'org_0000000000000000'"), 150);
    assert.equal(await n("SELECT count(*) AS n FROM raw.organization_members WHERE organization_id = 'org_0000000000000001'"), 2);
    const [a] = await warehouse("SELECT trigger_id, deployed_version::INTEGER AS deployed_version, json_array_length(secret_names)::INTEGER AS secrets FROM raw.actions WHERE name = 'Action 0'");
    assert.deepEqual(a, { trigger_id: 'post-login', deployed_version: 1, secrets: 2 });
    assert.equal((await warehouse("SELECT token_dialect FROM raw.resource_servers WHERE name = 'Acme API'"))[0].token_dialect, 'access_token_authz');

    const tokens = requests.filter((r) => r.path === '/oauth/token');
    assert.ok(tokens.every((r) => r.body.grant_type === 'client_credentials' && r.body.audience === AUDIENCE), 'a client credentials token for the Management API');
    assert.ok(requests.filter((r) => r.path.startsWith('/api/v2/')).every((r) => r.headers.authorization === 'Bearer recorded-auth0-access-token'));
    const users = requests.filter((r) => r.path === '/api/v2/users' && r.query.get('q'));
    assert.equal(users[0].query.get('q'), 'updated_at:[2025-01-01T00:00:00 TO *]');
    assert.ok(users.every((r) => r.query.get('sort') === 'updated_at:1' && r.query.get('search_engine') === 'v3' && r.query.get('per_page') === '100'));
    assert.ok(users.every((r) => Number(r.query.get('page')) <= 9), 'never past the first 1,000 search results');
    assert.ok(new Set(users.map((r) => r.query.get('q'))).size >= 4, 'users were read in windows');
    const logs = requests.filter((r) => r.path === '/api/v2/logs');
    assert.equal(logs[0].query.get('q'), 'date:[2025-01-01 TO *]');
    assert.equal(logs[0].query.get('sort'), 'date:1');
    assert.ok(logs.slice(1).every((r) => r.query.get('from') && r.query.get('take') === '100'), 'then by checkpoint');
    assert.ok(requests.some((r) => r.path === '/api/v2/organizations' && r.query.get('from')), 'organizations were paged by checkpoint');
    assert.ok(requests.some((r) => r.path === '/api/v2/roles' && r.query.get('page') === '1'), 'roles were paged');
  },
});
