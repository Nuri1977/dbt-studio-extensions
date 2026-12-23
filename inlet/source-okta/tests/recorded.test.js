'use strict';
// End to end against recorded Okta responses (tests/recorded/oktaApi.js,
// written by hand from Okta's API reference, not captured from a real org):
// check, discover, a first sync of every stream into a DuckDB warehouse
// (with one rate limit answer on the way), then new and changed data and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createOktaApi, ORIGIN } = require('./recorded/oktaApi');
const connector = require('../main');

const api = createOktaApi();
// The admin console address, pasted as it is.
const config = { domain: 'https://rosetta-test-admin.okta.com/admin/dashboard', api_token: api.token, start_date: '2025-01-01', lookback_minutes: 10 };

runRecordedApiSuite({
  name: 'Okta',
  type: 'source-okta',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Okta refused the API token \(Invalid token provided \(E0000011\)\)/,
  streams: ['users', 'groups', 'group_members', 'group_rules', 'applications', 'application_group_assignments', 'user_types', 'logs'],
  // Users changed after the start date (Okta's search, which includes
  // DEPROVISIONED users; 50 were last changed in 2024 and one exactly at
  // midnight, which gt leaves out); every group and its members (420 in
  // Everyone); System Log events of the last 89 days (Okta keeps 90).
  first: { users: 399, groups: 30, group_members: 921, group_rules: 4, applications: 12, application_group_assignments: 18, user_types: 2, logs: 4272 },
  // In each incremental stream: the records within 10 minutes before the
  // saved cursor, read again, and the new and changed ones (two new users,
  // one suspended (last changed in 2024) and one deprovisioned; a new group
  // and one whose members changed; five new events). The other streams are
  // full refresh (members: user 200 out of Everyone, three added).
  second: { users: 5, groups: 3, group_members: 924, group_rules: 4, applications: 13, application_group_assignments: 19, user_types: 2, logs: 6 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.users'), 402, 'user 10 was last changed in 2024 and arrives when suspended');
    assert.equal((await warehouse("SELECT status FROM raw.users WHERE login = 'user10@example.com'"))[0].status, 'SUSPENDED');
    assert.equal((await warehouse("SELECT status FROM raw.users WHERE login = 'user200@example.com'"))[0].status, 'DEPROVISIONED');
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE status = 'DEPROVISIONED'"), 27, 'deprovisioned users come with the search');
    const [u] = await warehouse("SELECT first_name, department, employee_number, type_id, credentials_provider_type, profile->>'contractorAgency' AS agency, typeof(last_updated) AS ty, last_login IS NULL AS never FROM raw.users WHERE id = '00u00000000000000060'");
    assert.deepEqual(u, { first_name: 'First60', department: 'Engineering', employee_number: '1060', type_id: 'oty00000000000000002', credentials_provider_type: 'OKTA', agency: 'Acme Staffing', ty: 'TIMESTAMP WITH TIME ZONE', never: true });
    assert.equal(await n('SELECT count(*) AS n FROM raw.groups'), 31);
    const [g] = await warehouse("SELECT name, type, last_changed = last_membership_updated AS by_members FROM raw.groups WHERE id = '00g00000000000000007'");
    assert.deepEqual(g, { name: 'Group 7', type: 'OKTA_GROUP', by_members: true });
    assert.equal((await warehouse("SELECT type FROM raw.groups WHERE name = 'Everyone'"))[0].type, 'BUILT_IN');
    assert.equal(await n("SELECT count(*) AS n FROM raw.group_members WHERE group_id = '00g00000000000000000'"), 421);
    assert.equal(await n("SELECT count(*) AS n FROM raw.group_members WHERE group_id = '00g00000000000000000' AND user_id = '00u00000000000000200'"), 0, 'members are read whole, so a removed member is gone');
    assert.equal((await warehouse("SELECT json_array_length(group_ids)::INTEGER AS g, expression FROM raw.group_rules WHERE name = 'Department rule 1'"))[0].expression, 'user.department=="Sales"');
    assert.equal(await n("SELECT count(*) AS n FROM raw.applications WHERE sign_on_mode = 'SAML_2_0'"), 7);
    assert.equal(await n('SELECT count(*) AS n FROM raw.logs'), 4277);
    const [e] = await warehouse("SELECT event_type, outcome_result, actor_alternate_id, client_country, json_array_length(request_ip_chain)::INTEGER AS ips FROM raw.logs WHERE uuid = '00004800-1c7b-11ef-9a2c-000000004800'");
    assert.deepEqual(e, { event_type: 'user.session.start', outcome_result: 'SUCCESS', actor_alternate_id: 'user300@example.com', client_country: 'Germany', ips: 1 });

    assert.ok(requests.every((r) => r.headers.authorization === `SSWS ${api.token}` || r.headers.authorization === 'SSWS wrong'), 'every request is signed with SSWS');
    const users = requests.filter((r) => r.path === '/api/v1/users');
    assert.equal(users[0].query.get('search'), 'lastUpdated gt "2025-01-01T00:00:00.000Z"');
    assert.ok(users.every((r) => r.query.get('sortBy') === 'lastUpdated' && r.query.get('sortOrder') === 'asc' && r.query.get('limit') === '200'));
    assert.ok(users.filter((r) => r.query.get('after')).length >= 1, 'users were paged with the Link header');
    assert.match(users[users.length - 1].query.get('search'), /^lastUpdated gt "\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"$/);
    const groups = requests.filter((r) => r.path === '/api/v1/groups');
    assert.equal(groups[0].query.get('search'), 'lastUpdated gt "1970-01-01T00:00:00.000Z" or lastMembershipUpdated gt "1970-01-01T00:00:00.000Z"', 'groups are read whole on the first sync');
    assert.ok(requests.some((r) => r.path === '/api/v1/groups/00g00000000000000000/users' && r.query.get('after')), 'Everyone\'s members were paged');
    const logs = requests.filter((r) => r.path === '/api/v1/logs');
    assert.ok(logs.every((r) => r.query.get('until') && r.query.get('since') && r.query.get('sortOrder') === 'ASCENDING' && r.query.get('limit') === '1000'), 'bounded System Log requests, oldest first');
    const firstSince = Date.parse(logs[0].query.get('since'));
    assert.ok(Math.abs(firstSince - (Date.now() - 89 * 86400000)) < 10 * 60000, 'a start date older than Okta keeps becomes 89 days back');
    assert.ok(logs.filter((r) => r.query.get('after')).length >= 4, 'the System Log was paged');
    assert.equal(requests.filter((r) => r.path === '/api/v1/meta/types/user')[0].query.get('limit'), null);
  },
});
