'use strict';
// End to end against recorded New Relic responses (tests/recorded/newRelicApi.js,
// sample data written by hand in the shape of New Relic's NerdGraph docs,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createNewRelicApi } = require('./recorded/newRelicApi');
const connector = require('../main');

// Ten days ago, so that the sample issues (laid out after it) are all in the past.
const startDate = new Date(Date.now() - 10 * 24 * 3600000).toISOString().slice(0, 10);
const api = createNewRelicApi({ start: Date.parse(startDate) });
// The key pasted with spaces around it, on the EU region.
const config = { region: 'EU', api_key: ` ${api.key} `, account_id: api.account, start_date: startDate, lookback_hours: 24, entity_query: '', include_users: true };

runRecordedApiSuite({
  name: 'New Relic',
  type: 'source-new-relic',
  connector,
  api: { origins: { 'https://api.eu.newrelic.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'NRAK-WRONG' },
  badMessage: /New Relic \(EU\) refused the user key: Invalid API key/,
  streams: ['accounts', 'entities', 'dashboards', 'synthetic_monitors', 'alert_policies', 'nrql_conditions', 'issues', 'incidents', 'authentication_domains', 'users'],
  // Every account, entity of the account (not the other account's 20),
  // dashboard (and dashboard page), monitor, policy, condition, domain and
  // user; issues and incidents open at some time since the start date
  // (100 new ones and 3 older ones that changed after it; 60 incidents).
  first: { accounts: 2, entities: 365, dashboards: 40, synthetic_monitors: 25, alert_policies: 130, nrql_conditions: 260, issues: 103, incidents: 60, authentication_domains: 2, users: 535 },
  // Full refresh streams again in full (a new policy and user); issues and
  // incidents from 24 hours before the saved cursor: the last ones of the
  // first sync again, the 4 new and 2 closed issues, the 3 new and 1 closed incidents.
  second: { accounts: 2, entities: 365, dashboards: 40, synthetic_monitors: 25, alert_policies: 131, nrql_conditions: 260, issues: 18, incidents: 13, authentication_domains: 2, users: 536 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers['api-key'] === api.key || r.headers['api-key'] === 'NRAK-WRONG'), 'the user key on every request, trimmed');
    assert.ok(requests.every((r) => r.body.query), 'every request is a GraphQL query');
    assert.ok(requests.filter((r) => /aiIssues/.test(r.body.query)).every((r) => r.headers['nerd-graph-unsafe-experimental-opt-in'] === 'AiIssues'), 'the opt-in header on issue queries');
    assert.ok(requests.filter((r) => /entitySearch/.test(r.body.query)).every((r) => r.body.variables.query.startsWith(`accountId = ${api.account}`)), 'entity search kept to the account');
    assert.ok(requests.filter((r) => /entitySearch/.test(r.body.query) && r.body.variables.cursor).length >= 2, 'entity search was paged');
    assert.ok(requests.filter((r) => /authenticationDomains \(id/.test(r.body.query) && r.body.variables.cursor).length >= 2, 'users were paged');

    assert.equal(await n('SELECT count(*) AS n FROM raw.issues'), 107);
    const [closed] = await warehouse("SELECT state, closed_by, closed_at IS NOT NULL AS done, title, description, json_extract_string(entity_names, '$[0]') AS entity FROM raw.issues WHERE issue_id LIKE '%000000000010'");
    assert.deepEqual(closed, { state: 'CLOSED', closed_by: 'user2@example.com', done: true, title: "Web throughput < 50 for at least 5 minutes on 'service-10'", description: 'Condition 10', entity: 'service-10' });
    const [fromText] = await warehouse("SELECT strftime(created_at, '%Y') AS y FROM raw.issues WHERE issue_id LIKE '%000000000005'");
    assert.ok(Number(fromText.y) >= 2026, 'epoch milliseconds sent as text are read as a time');
    assert.equal(await n("SELECT count(*) AS n FROM raw.incidents WHERE state = 'CLOSED'"), 21);
    const [inc] = await warehouse("SELECT json_extract_string(policy_ids, '$[0]') AS policy, condition_family_id, entity_name AS name FROM raw.incidents WHERE incident_id = 'inc-2'");
    assert.deepEqual(inc, { policy: '30002', condition_family_id: '500002', name: 'service-2' });
    const [dash] = await warehouse("SELECT parent_guid IS NOT NULL AS is_page, permissions, owner_email, owner_user_id::VARCHAR AS owner_user_id FROM raw.dashboards WHERE name = 'Dashboard 0 / Page 2'");
    assert.deepEqual(dash, { is_page: true, permissions: 'PUBLIC_READ_WRITE', owner_email: 'user10@example.com', owner_user_id: '1010' });
    const [mon] = await warehouse("SELECT monitor_type, period_minutes::INT AS period_minutes, status, success_rate, locations_failing::INT AS locations_failing FROM raw.synthetic_monitors WHERE name = 'Monitor 3'");
    assert.deepEqual(mon, { monitor_type: 'SCRIPT_BROWSER', period_minutes: 15, status: 'FAILED', success_rate: 0.5, locations_failing: 2 });
    const [ent] = await warehouse("SELECT entity_type, json_extract_string(tags, '$.environment') AS env, json_array_length(json_extract(tags, '$.team'))::INT AS teams, last_reporting_change_at IS NOT NULL AS changed FROM raw.entities WHERE name = 'service-1'");
    assert.deepEqual(ent, { entity_type: 'INFRA_HOST_ENTITY', env: 'production', teams: 2, changed: true });
    const [cond] = await warehouse("SELECT type, nrql_query, json_extract_string(terms, '$[0].priority') AS priority, json_extract(signal, '$.aggregationWindow')::INT AS window FROM raw.nrql_conditions WHERE id = '500001'");
    assert.deepEqual(cond, { type: 'BASELINE', nrql_query: "SELECT average(duration) FROM Transaction WHERE appName = 'service-1'", priority: 'CRITICAL', window: 60 });
    const [u] = await warehouse("SELECT type, requested_user_type, json_extract_string(groups, '$[0]') AS grp, authentication_domain_id FROM raw.users WHERE id = '1007'");
    assert.deepEqual(u, { type: 'Core', requested_user_type: 'Full platform', grp: 'Data team', authentication_domain_id: 'a1b2c3d4-0000-4000-8000-000000000001' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE authentication_domain_id LIKE '%0002'"), 16);
  },
});
