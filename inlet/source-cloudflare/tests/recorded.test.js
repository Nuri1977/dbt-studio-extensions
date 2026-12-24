'use strict';
// End to end against recorded Cloudflare responses (tests/recorded/
// cloudflareApi.js, sample data written by hand in the shape of Cloudflare's
// API reference, not captured from a real account): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer on
// the way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCloudflareApi } = require('./recorded/cloudflareApi');
const connector = require('../main');

const api = createCloudflareApi();
// A token pasted with spaces around it; every account the token can read.
const config = { api_token: ` ${api.token} `, account_id: '', start_date: '2024-01-01', lookback_minutes: 15 };

runRecordedApiSuite({
  name: 'Cloudflare',
  type: 'source-cloudflare',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong-token' },
  badMessage: /Cloudflare refused the API token \(Invalid access token\)/,
  streams: ['accounts', 'zones', 'dns_records', 'account_members', 'workers_scripts', 'pages_projects', 'r2_buckets', 'load_balancers', 'zone_rulesets', 'audit_logs'],
  // Both accounts; 120 zones over 3 pages; every DNS record (one zone has
  // 1,203, over two pages of 1,000); members of both accounts; Workers
  // scripts; Pages projects (23 in pages of 10, none in account B); R2
  // buckets (1,012 in account A, over two cursor pages); load balancers of
  // the 6 zones that have them; rulesets (one zone has 55, over two cursor
  // pages); every audit log since the start date (2,400 over 40 days).
  first: { accounts: 2, zones: 120, dns_records: 1621, account_members: 67, workers_scripts: 18, pages_projects: 23, r2_buckets: 1016, load_balancers: 12, zone_rulesets: 412, audit_logs: 2400 },
  // Full refresh streams again in full (a new zone with 2 DNS records and 3
  // rulesets, a new member, Worker and 4 buckets); audit logs: the one at the
  // saved cursor, read again (15 minutes of look-back), and the 7 new ones.
  second: { accounts: 2, zones: 121, dns_records: 1623, account_members: 68, workers_scripts: 19, pages_projects: 23, r2_buckets: 1020, load_balancers: 12, zone_rulesets: 415, audit_logs: 8 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.token}` || r.headers.authorization === 'Bearer wrong-token'), 'the token, trimmed, as a bearer token on every request');
    assert.ok(requests.every((r) => r.method === 'GET'), 'only reads');

    const [a] = await warehouse(`SELECT name, type, enforce_twofactor, parent_org_name, typeof(created_on) AS ty FROM raw.accounts WHERE id = '${api.accountA}'`);
    assert.deepEqual(a, { name: 'Acme Web', type: 'enterprise', enforce_twofactor: true, parent_org_name: 'Acme Group', ty: 'TIMESTAMP WITH TIME ZONE' });
    const [z] = await warehouse("SELECT name, status, type, account_id, account_name, plan_name, name_servers->>0 AS ns, development_mode::INTEGER AS dev FROM raw.zones WHERE name = 'shop-100.example'");
    assert.deepEqual(z, { name: 'shop-100.example', status: 'active', type: 'full', account_id: api.accountB, account_name: 'Acme Labs', plan_name: 'Pro Website', ns: 'ada.ns.cloudflare.com', dev: 7200 });
    assert.equal(await n(`SELECT count(*) AS n FROM raw.zones WHERE account_id = '${api.accountA}'`), 81);
    assert.equal(await n("SELECT count(*) AS n FROM raw.zones WHERE status = 'pending'"), 8);

    const zone0 = api.data().zones[0];
    assert.equal(await n(`SELECT count(*) AS n FROM raw.dns_records WHERE zone_id = '${zone0.id}'`), 1203, 'the zone ID from the parent zone');
    const [d] = await warehouse(`SELECT name, type, content, proxied, ttl::INTEGER AS ttl, priority::INTEGER AS priority, zone_name FROM raw.dns_records WHERE id = '${api.data().dns[zone0.id][3].id}'`);
    assert.deepEqual(d, { name: 'host-3.shop-000.example', type: 'MX', content: 'mail.shop-000.example', proxied: false, ttl: 3600, priority: 10, zone_name: 'shop-000.example' });
    const changed = api.data().dns[api.data().zones[1].id][0];
    assert.equal((await warehouse(`SELECT content FROM raw.dns_records WHERE id = '${changed.id}'`))[0].content, '203.0.113.7', 'the changed record, read again');

    const [m] = await warehouse(`SELECT email, status, first_name, two_factor_authentication_enabled AS tfa, role_names->>0 AS role FROM raw.account_members WHERE account_id = '${api.accountA}' AND email = 'member3@acme-web.example'`);
    assert.deepEqual(m, { email: 'member3@acme-web.example', status: 'accepted', first_name: 'First3', tfa: false, role: 'Administrator' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.account_members WHERE status = 'pending'"), 4);
    const [w] = await warehouse(`SELECT handlers->>1 AS h, usage_model, last_deployed_from, compatibility_flags->>0 AS flag FROM raw.workers_scripts WHERE account_id = '${api.accountA}' AND id = 'web-worker-3'`);
    assert.deepEqual(w, { h: 'scheduled', usage_model: 'standard', last_deployed_from: 'wrangler', flag: 'nodejs_compat' });
    const [pp] = await warehouse("SELECT subdomain, source_type, repo_name, build_command, latest_deployment_status, latest_deployment_stage FROM raw.pages_projects WHERE name = 'site-5'");
    assert.deepEqual(pp, { subdomain: 'site-5.pages.dev', source_type: 'gitlab', repo_name: 'site-5', build_command: 'npm run build', latest_deployment_status: 'failure', latest_deployment_stage: 'deploy' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.pages_projects WHERE source_type IS NULL"), 5, 'direct uploads have no source');
    assert.equal(await n("SELECT count(*) AS n FROM raw.r2_buckets WHERE jurisdiction = 'eu'"), 20);
    const [b] = await warehouse("SELECT location, storage_class, creation_date::VARCHAR AS created FROM raw.r2_buckets WHERE name = 'web-bucket-0008'");
    assert.deepEqual(b, { location: 'weur', storage_class: 'InfrequentAccess', created: '2024-06-01 08:00:00+00' });
    const [lb] = await warehouse(`SELECT name, steering_policy, session_affinity, default_pools->>0 AS pool FROM raw.load_balancers WHERE zone_id = '${zone0.id}' AND proxied`);
    assert.deepEqual(lb, { name: 'lb-0.shop-000.example', steering_policy: 'dynamic_latency', session_affinity: 'cookie', pool: '17b5962d775c646f3f9725cbc7a53df4' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.zone_rulesets WHERE id = 'efb7b8c949ac4650a09736fc376e9aee'"), 121, 'the managed ruleset once per zone, keyed by zone and ID');
    assert.equal(await n(`SELECT count(*) AS n FROM raw.zone_rulesets WHERE zone_id = '${zone0.id}'`), 55);

    assert.equal(await n('SELECT count(*) AS n FROM raw.audit_logs'), 2407);
    const [l] = await warehouse("SELECT account_id, action_type, action_result, actor_email, actor_type, interface, resource_type, new_value, metadata->>'zone_name' AS zone, typeof(\"when\") AS ty FROM raw.audit_logs WHERE id = 'd5b0f326-1b3c-4f4e-9b2d-000000000100'");
    assert.deepEqual(l, { account_id: api.accountA, action_type: 'update', action_result: true, actor_email: 'member0@acme-web.example', actor_type: 'Cloudflare', interface: 'UI', resource_type: 'zone', new_value: '{"value":"on","id":"ssl-100"}', zone: 'shop-020.example', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n(`SELECT count(*) AS n FROM raw.audit_logs WHERE account_id = '${api.accountB}'`), 482);

    const zones = requests.filter((r) => r.path === '/client/v4/zones');
    assert.deepEqual(zones.slice(0, 3).map((r) => [r.query.get('page'), r.query.get('per_page'), r.query.get('order')]), [['1', '50', 'name'], ['2', '50', 'name'], ['3', '50', 'name']], 'zones paged by page and per_page');
    assert.ok(zones.every((r) => !r.query.has('account.id')), 'no account filter without an account ID');
    const dns0 = requests.filter((r) => r.path === `/client/v4/zones/${zone0.id}/dns_records`);
    assert.deepEqual(dns0.slice(0, 2).map((r) => [r.query.get('page'), r.query.get('per_page')]), [['1', '1000'], ['2', '1000']]);
    const buckets = requests.filter((r) => r.path === `/client/v4/accounts/${api.accountA}/r2/buckets`);
    assert.ok(buckets.some((r) => r.query.get('cursor')), 'R2 buckets paged with the cursor');
    const rulesets0 = requests.filter((r) => r.path === `/client/v4/zones/${zone0.id}/rulesets`);
    assert.ok(rulesets0.some((r) => r.query.get('cursor')), 'rulesets paged with the cursor');
    const audit = requests.filter((r) => r.path === `/client/v4/accounts/${api.accountA}/audit_logs`);
    assert.equal(audit[0].query.get('since'), '2024-01-01T00:00:00.000Z', 'audit logs from the start date');
    assert.ok(audit.every((r) => r.query.get('direction') === 'asc' && r.query.get('per_page') === '1000' && /^\d{4}-\d\d-\d\dT/.test(r.query.get('before'))));
    const last = audit[audit.length - 1];
    assert.ok(Math.abs(Date.parse(last.query.get('since')) - (Date.now() - 45 * 60000)) < 5 * 60000, 'the incremental sync starts 15 minutes before the saved cursor');
  },
});
