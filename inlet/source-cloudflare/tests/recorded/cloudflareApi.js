'use strict';
// Recorded Cloudflare API (v4) for the tests, written by hand from
// Cloudflare's own API reference (developers.cloudflare.com/api and
// developers.cloudflare.com/fundamentals/api), in the shape it documents.
// NOT captured from a real account: every record here is sample data made up
// for the tests.
//
// https://api.cloudflare.com/client/v4, signed in with an API token as
// "Authorization: Bearer <token>". A missing or malformed header answers 400
// (code 6003, "Invalid request headers"); a wrong token 403 (code 9109,
// "Invalid access token"). Every answer is the v4 envelope { success, errors:
// [{ code, message }], messages, result, result_info }.
//
// Lists: accounts (page from 1, per_page 5 to 50; result_info page, per_page,
// count, total_count), zones (page, per_page 5 to 50, account.id, order=name,
// direction; result_info with total_pages), DNS records per zone (page,
// per_page up to 5,000,000, default 100; total_pages), account members (page,
// per_page 5 to 50), Workers scripts (one list, no paging), Pages projects
// (page, per_page, default 10; total_pages), R2 buckets (per_page 1 to 1000,
// default 20, and an opaque cursor in result_info.cursor while more follow;
// result.buckets), load balancers per zone (one list), rulesets per zone
// (per_page 1 to 50 and cursor; result_info.cursors.after while more follow),
// and account audit logs (page, per_page 1 to 1000, since and before in RFC
// 3339, direction asc or desc; the envelope without result_info). One 429
// on the way, with Retry-After.

const ORIGIN = 'https://api.cloudflare.com';
const TOKEN = 'recorded-cloudflare-api-token-00000000000000';
const ACCOUNT_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const ACCOUNT_B = 'f0e1d2c3b4a5968778695a4b3c2d1e0f';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2024-06-01T00:00:00Z');
const COUNTS = { zones: 120, zonesInA: 80, membersA: 60, membersB: 7, workersA: 15, workersB: 3, pagesA: 23, bucketsA: 1012, bucketsB: 4 };

const iso = (t) => new Date(t).toISOString();
const pad = (k, n) => String(k).padStart(n, '0');
const hex = (prefix, k) => `${prefix}${pad(k.toString(16), 32 - prefix.length)}`;
const envelope = (result, resultInfo) => ({ json: { success: true, errors: [], messages: [], result, ...(resultInfo ? { result_info: resultInfo } : {}) } });
const fail = (status, code, message, extra = {}) => ({ status, json: { success: false, errors: [{ code, message, ...extra }], messages: [], result: null } });
const bad = (message) => fail(400, 1001, message);
const cursorOf = (offset) => Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
const offsetOf = (cursor) => {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString()).o;
  } catch (e) {
    return null;
  }
};

const createCloudflareApi = () => {
  let data;
  let calls = 0;
  // Audit logs are laid out back from when this module was loaded: account
  // A one every 30 minutes for 40 days, the newest 30 minutes ago; account B
  // one every 2 hours, the newest 90 minutes ago.
  const NOW = Date.now();

  const zoneId = (k) => hex('023e105f4ecef8ad9ca31a8372d0', k);
  const zone = (k, at) => ({
    id: zoneId(k),
    name: `${['shop', 'blog', 'app', 'docs'][k % 4]}-${pad(k, 3)}.example`,
    status: k % 15 === 7 ? 'pending' : k % 40 === 39 ? 'moved' : 'active',
    paused: k % 30 === 29,
    type: k % 10 === 9 ? 'partial' : 'full',
    development_mode: k % 25 === 0 ? 7200 : 0,
    name_servers: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'],
    original_name_servers: ['ns1.registrar.example', 'ns2.registrar.example'],
    original_registrar: 'registrar example, inc.',
    original_dnshost: null,
    vanity_name_servers: [],
    created_on: iso(at),
    modified_on: iso(at + DAY),
    activated_on: k % 15 === 7 ? null : iso(at + HOUR),
    meta: { step: 2, custom_certificate_quota: 0, page_rule_quota: 3, phishing_detected: false },
    owner: { id: null, type: 'organization', name: null },
    account: k < COUNTS.zonesInA || k >= COUNTS.zones ? { id: ACCOUNT_A, name: 'Acme Web' } : { id: ACCOUNT_B, name: 'Acme Labs' },
    permissions: ['#zone:read', '#dns_records:read'],
    plan: [{ id: '0feeeeeeeeeeeeeeeeeeeeeeeeeeeeee', name: 'Free Website' }, { id: '94f3b7b768b0458b56d2cac4fe5ec0f9', name: 'Pro Website' }, { id: '1ac039f6c29b691475c3d74fe588d1ae', name: 'Business Website' }][k % 3],
  });

  const dnsRecord = (zk, j, at) => {
    const type = ['A', 'AAAA', 'CNAME', 'MX', 'TXT'][j % 5];
    const z = `${['shop', 'blog', 'app', 'docs'][zk % 4]}-${pad(zk, 3)}.example`;
    return {
      id: hex(`372e67954025e0ba6aaa6d58${pad(zk, 3)}`, j),
      name: j === 0 ? z : `host-${j}.${z}`,
      type,
      content: { A: `198.51.100.${j % 250}`, AAAA: `2001:db8::${j.toString(16)}`, CNAME: `origin-${j % 7}.example.net`, MX: `mail.${z}`, TXT: `v=spf1 include:_spf.example.net ~all` }[type],
      proxiable: ['A', 'AAAA', 'CNAME'].includes(type),
      proxied: ['A', 'AAAA', 'CNAME'].includes(type) && j % 2 === 0,
      ttl: j % 3 === 0 ? 3600 : 1,
      ...(type === 'MX' ? { priority: 10 } : {}),
      comment: j % 9 === 0 ? `Added for ticket ${j}` : null,
      tags: j % 11 === 0 ? ['owner:web-team'] : [],
      settings: type === 'CNAME' ? { flatten_cname: false } : {},
      meta: {},
      created_on: iso(at),
      modified_on: iso(at + j * MINUTE),
      comment_modified_on: j % 9 === 0 ? iso(at) : undefined,
    };
  };

  const member = (account, k) => ({
    id: hex(account === ACCOUNT_A ? '4536bcfad5faccb111b47003c79917' : '9a7806061c88ada191ed06f989cc3d', k),
    email: `member${k}@${account === ACCOUNT_A ? 'acme-web' : 'acme-labs'}.example`,
    status: k % 13 === 12 ? 'pending' : 'accepted',
    user: {
      id: hex('7c5dae5552338874e5053f2534', k),
      email: `member${k}@${account === ACCOUNT_A ? 'acme-web' : 'acme-labs'}.example`,
      first_name: k % 13 === 12 ? null : `First${k}`,
      last_name: k % 13 === 12 ? null : `Last${k}`,
      two_factor_authentication_enabled: k % 4 !== 3,
    },
    roles: [k === 0
      ? { id: '33666b9c79b9a5273fc7344ff42f953d', name: 'Super Administrator - All Privileges', description: 'Can edit any Cloudflare setting, make purchases, update billing, and manage memberships.', permissions: { analytics: { read: true, write: true }, dns: { read: true, write: true } } }
      : { id: '05784afa30c1afe1440e79d9351c7430', name: k % 3 ? 'Administrator Read Only' : 'Administrator', description: 'Can access the full account in read-only mode.', permissions: { analytics: { read: true, write: false }, dns: { read: true, write: k % 3 === 0 } } }],
    policies: k % 10 === 5 ? [{ id: hex('f267e341f3dd4697bd3b9f71dd', k), access: 'allow', permission_groups: [{ id: 'c8fed203ed3043cba015a93ad1616f1f', meta: { label: 'load_balancer_admin' }, name: 'Zone Read' }], resource_groups: [] }] : [],
  });

  const script = (account, k, at) => ({
    id: `${account === ACCOUNT_A ? 'web' : 'labs'}-worker-${k}`,
    tag: hex('e8f70fdbc8b1fb0b8ddb1af166', k),
    etag: hex('ea95132c15732412d22c1476fa', k),
    handlers: k % 4 === 3 ? ['fetch', 'scheduled'] : ['fetch'],
    compatibility_date: '2024-09-23',
    compatibility_flags: k % 2 ? ['nodejs_compat'] : [],
    usage_model: 'standard',
    has_assets: k % 5 === 0,
    has_modules: true,
    logpush: k % 6 === 0,
    placement: k % 7 === 0 ? { mode: 'smart' } : {},
    tail_consumers: [],
    observability: { enabled: k % 2 === 0, head_sampling_rate: 1 },
    last_deployed_from: ['wrangler', 'dash', 'api'][k % 3],
    created_on: iso(at),
    modified_on: iso(at + 3 * DAY),
  });

  const pagesProject = (k, at) => ({
    id: `7b162ea7-7367-4d67-bcde-1160995d5${pad(k, 3)}`,
    name: `site-${k}`,
    subdomain: `site-${k}.pages.dev`,
    domains: [`site-${k}.pages.dev`, ...(k % 3 === 0 ? [`www.site-${k}.example`] : [])],
    production_branch: 'main',
    created_on: iso(at),
    source: k % 4 === 3 ? null : { type: k % 2 ? 'gitlab' : 'github', config: { owner: 'acme', repo_name: `site-${k}`, production_branch: 'main', pr_comments_enabled: true, deployments_enabled: true } },
    build_config: { build_command: 'npm run build', destination_dir: 'dist', root_dir: '', web_analytics_tag: null, web_analytics_token: null },
    latest_deployment: { id: `f64788e9-fccd-4d4a-a28a-cb84f88f6${pad(k, 3)}`, url: `https://f64788e9.site-${k}.pages.dev`, environment: 'production', created_on: iso(at + 5 * DAY), latest_stage: { name: 'deploy', status: k % 8 === 5 ? 'failure' : 'success', started_on: iso(at + 5 * DAY), ended_on: iso(at + 5 * DAY + MINUTE) } },
    canonical_deployment: { id: `f64788e9-fccd-4d4a-a28a-cb84f88f6${pad(k, 3)}`, environment: 'production' },
  });

  const bucket = (account, k, at) => ({
    name: `${account === ACCOUNT_A ? 'web' : 'labs'}-bucket-${pad(k, 4)}`,
    creation_date: iso(at),
    location: ['weur', 'enam', 'wnam', 'apac'][k % 4],
    jurisdiction: k % 50 === 49 ? 'eu' : 'default',
    storage_class: k % 9 === 8 ? 'InfrequentAccess' : 'Standard',
  });

  const loadBalancer = (zk, j, at) => ({
    id: hex(`699d98642c564d2e855e9661899b${pad(zk, 2)}`, j),
    name: `lb-${j}.${['shop', 'blog', 'app', 'docs'][zk % 4]}-${pad(zk, 3)}.example`,
    description: j ? 'Failover' : 'Primary',
    enabled: true,
    proxied: j === 0,
    ttl: 30,
    steering_policy: j ? 'off' : 'dynamic_latency',
    session_affinity: j ? 'none' : 'cookie',
    fallback_pool: '9290f38c5d07c2e2f4df57b1f61d4196',
    default_pools: ['17b5962d775c646f3f9725cbc7a53df4', '9290f38c5d07c2e2f4df57b1f61d4196'],
    region_pools: { WNAM: ['17b5962d775c646f3f9725cbc7a53df4'] },
    pop_pools: {},
    country_pools: {},
    rules: [],
    created_on: iso(at),
    modified_on: iso(at + DAY),
  });

  const rulesetsOf = (zk, at, n) =>
    Array.from({ length: n }, (_, j) => {
      if (j === 0) return { id: 'efb7b8c949ac4650a09736fc376e9aee', name: 'Cloudflare Managed Ruleset', description: 'Created by the Cloudflare security team, this ruleset is designed to provide fast and effective protection for all your applications.', kind: 'managed', phase: 'http_request_firewall_managed', version: '72', last_updated: iso(at) };
      return {
        id: hex(`2f2feab2026849078ba485f918791b${pad(zk, 2)}`, j),
        name: j === 1 ? 'default' : `Custom rules ${j}`,
        description: '',
        kind: 'zone',
        phase: ['http_request_firewall_custom', 'http_ratelimit', 'http_request_dynamic_redirect'][j % 3],
        version: String(j),
        last_updated: iso(at + j * HOUR),
      };
    });

  const auditLog = (account, k, at) => ({
    id: `${account === ACCOUNT_A ? 'd5b0f326' : 'b1c9e7a2'}-1b3c-4f4e-9b2d-${pad(k, 12)}`,
    action: { result: k % 50 !== 49, type: ['update', 'create', 'delete', 'login'][k % 4] },
    actor: { id: hex('f6b5de0326bb5182b8a4840ee0', k % 10), email: `member${k % 10}@acme-web.example`, ip: `198.51.100.${k % 250}`, type: k % 25 === 0 ? 'Cloudflare' : 'user' },
    interface: k % 3 ? 'UI' : 'API',
    metadata: { zone_name: `shop-${pad(k % 80, 3)}.example` },
    newValue: k % 4 === 0 ? `{"value":"on","id":"ssl-${k}"}` : '',
    oldValue: k % 4 === 0 ? '{"value":"off"}' : '',
    owner: { id: account },
    resource: { id: hex('4d5cf20b1d0d8a4d1aa5e8c38f', k % 80), type: k % 4 === 3 ? 'account' : 'zone' },
    when: iso(at),
  });

  const build = () => {
    const zones = Array.from({ length: COUNTS.zones }, (_, k) => zone(k, T0 + k * DAY));
    const dns = {};
    const rulesets = {};
    const lbs = {};
    zones.forEach((z, k) => {
      dns[z.id] = Array.from({ length: k === 0 ? 1203 : 2 + (k % 4) }, (_, j) => dnsRecord(k, j, T0 + k * DAY + HOUR));
      rulesets[z.id] = rulesetsOf(k, T0 + k * DAY, k === 0 ? 55 : 3);
      lbs[z.id] = k < 6 ? [loadBalancer(k, 0, T0 + k * DAY), loadBalancer(k, 1, T0 + k * DAY)] : [];
    });
    data = {
      accounts: [
        { id: ACCOUNT_A, name: 'Acme Web', type: 'enterprise', created_on: iso(T0 - 300 * DAY), settings: { abuse_contact_email: 'abuse@acme-web.example', enforce_twofactor: true }, managed_by: { parent_org_id: '8d5f02a4f6d74c09a1c5a0b6e3e2a7c1', parent_org_name: 'Acme Group' } },
        { id: ACCOUNT_B, name: 'Acme Labs', type: 'standard', created_on: iso(T0 - 100 * DAY), settings: { abuse_contact_email: null, enforce_twofactor: false } },
      ],
      zones,
      dns,
      rulesets,
      lbs,
      members: { [ACCOUNT_A]: Array.from({ length: COUNTS.membersA }, (_, k) => member(ACCOUNT_A, k)), [ACCOUNT_B]: Array.from({ length: COUNTS.membersB }, (_, k) => member(ACCOUNT_B, k)) },
      workers: { [ACCOUNT_A]: Array.from({ length: COUNTS.workersA }, (_, k) => script(ACCOUNT_A, k, T0 + k * DAY)), [ACCOUNT_B]: Array.from({ length: COUNTS.workersB }, (_, k) => script(ACCOUNT_B, k, T0 + k * DAY)) },
      pages: { [ACCOUNT_A]: Array.from({ length: COUNTS.pagesA }, (_, k) => pagesProject(k, T0 + k * DAY)), [ACCOUNT_B]: [] },
      buckets: { [ACCOUNT_A]: Array.from({ length: COUNTS.bucketsA }, (_, k) => bucket(ACCOUNT_A, k, T0 + k * HOUR)), [ACCOUNT_B]: Array.from({ length: COUNTS.bucketsB }, (_, k) => bucket(ACCOUNT_B, k, T0 + k * HOUR)) },
      audit: {
        [ACCOUNT_A]: Array.from({ length: 40 * 48 }, (_, k) => auditLog(ACCOUNT_A, k, NOW - (40 * 48 - k) * 30 * MINUTE)),
        [ACCOUNT_B]: Array.from({ length: 40 * 12 }, (_, k) => auditLog(ACCOUNT_B, k, NOW - 90 * MINUTE - (40 * 12 - 1 - k) * 2 * HOUR)),
      },
    };
  };
  build();

  const intParam = (req, name, def) => {
    if (!req.query.has(name)) return def;
    const v = Number(req.query.get(name));
    return Number.isInteger(v) ? v : NaN;
  };

  // page and per_page, with the result_info the endpoint documents.
  const paged = (req, rows, { min = 1, max = Infinity, def = 20, totalPages = true }) => {
    const page = intParam(req, 'page', 1);
    const perPage = intParam(req, 'per_page', def);
    if (!(page >= 1)) return bad('page must be 1 or more');
    if (!(perPage >= min && perPage <= max)) return bad(`per_page must be between ${min} and ${max}`);
    const slice = rows.slice((page - 1) * perPage, page * perPage);
    const info = { page, per_page: perPage, count: slice.length, total_count: rows.length, ...(totalPages ? { total_pages: Math.max(1, Math.ceil(rows.length / perPage)) } : {}) };
    return envelope(slice, info);
  };

  // A cursor list: per_page and an opaque cursor, the next one only while more follow.
  const cursored = (req, rows, max, def) => {
    const perPage = intParam(req, 'per_page', def);
    if (!(perPage >= 1 && perPage <= max)) return { error: bad(`per_page must be between 1 and ${max}`) };
    const offset = req.query.get('cursor') ? offsetOf(req.query.get('cursor')) : 0;
    if (offset === null) return { error: bad('Invalid cursor') };
    const slice = rows.slice(offset, offset + perPage);
    return { slice, perPage, next: offset + perPage < rows.length ? cursorOf(offset + perPage) : null };
  };

  const zoneById = (id) => data.zones.find((z) => z.id === id);
  const accountById = (id) => data.accounts.find((a) => a.id === id);

  const handler = (req) => {
    const auth = req.headers.authorization || '';
    if (!/^Bearer \S+$/.test(auth)) return fail(400, 6003, 'Invalid request headers', { error_chain: [{ code: 6111, message: 'Invalid format for Authorization header' }] });
    if (auth !== `Bearer ${TOKEN}`) return fail(403, 9109, 'Invalid access token');
    calls += 1;
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1' }, json: { success: false, errors: [{ code: 971, message: 'Please wait and consider throttling your request speed' }], messages: [], result: null } };
    if (req.method !== 'GET') return fail(405, 10000, 'Method not allowed');
    const p = req.path.replace(/^\/client\/v4/, '');
    if (p === '/accounts') {
      const rows = data.accounts.slice().sort((a, b) => (req.query.get('direction') === 'desc' ? -1 : 1) * a.name.localeCompare(b.name));
      return paged(req, rows, { min: 5, max: 50, def: 20, totalPages: false });
    }
    if (p === '/zones') {
      let rows = data.zones.slice();
      if (req.query.get('account.id')) rows = rows.filter((z) => z.account.id === req.query.get('account.id'));
      if (req.query.get('order') === 'name') rows.sort((a, b) => a.name.localeCompare(b.name));
      if (req.query.get('direction') === 'desc') rows.reverse();
      return paged(req, rows, { min: 5, max: 50, def: 20 });
    }
    let m = /^\/zones\/([0-9a-f]{32})\/(dns_records|load_balancers|rulesets)$/.exec(p);
    if (m) {
      const z = zoneById(m[1]);
      if (!z) return fail(404, 7003, 'Could not route to /zones/' + m[1] + ', perhaps your object identifier is invalid?');
      if (m[2] === 'dns_records') return paged(req, data.dns[z.id], { min: 1, max: 5000000, def: 100 });
      if (m[2] === 'load_balancers') return envelope(data.lbs[z.id], { page: 1, per_page: 20, count: data.lbs[z.id].length, total_count: data.lbs[z.id].length });
      const c = cursored(req, data.rulesets[z.id], 50, 50);
      if (c.error) return c.error;
      return envelope(c.slice, { ...(c.next ? { cursors: { after: c.next } } : {}) });
    }
    m = /^\/accounts\/([0-9a-f]{32})\/(members|workers\/scripts|pages\/projects|r2\/buckets|audit_logs)$/.exec(p);
    if (m) {
      const a = accountById(m[1]);
      if (!a) return fail(403, 9109, 'Unauthorized to access requested resource');
      if (m[2] === 'members') return paged(req, data.members[a.id], { min: 5, max: 50, def: 20, totalPages: false });
      if (m[2] === 'workers/scripts') return envelope(data.workers[a.id]);
      if (m[2] === 'pages/projects') return paged(req, data.pages[a.id], { def: 10 });
      if (m[2] === 'r2/buckets') {
        const c = cursored(req, data.buckets[a.id], 1000, 20);
        if (c.error) return c.error;
        return envelope({ buckets: c.slice }, { per_page: c.perPage, total_count: data.buckets[a.id].length, ...(c.next ? { cursor: c.next } : {}) });
      }
      // Audit logs: since and before in RFC 3339 (a day or a time).
      const since = req.query.has('since') ? Date.parse(req.query.get('since')) : -Infinity;
      const before = req.query.has('before') ? Date.parse(req.query.get('before')) : Infinity;
      if (Number.isNaN(since) || Number.isNaN(before)) return bad('since and before must be RFC 3339 dates');
      let rows = data.audit[a.id].filter((l) => Date.parse(l.when) > since && Date.parse(l.when) < before);
      if (req.query.get('direction') !== 'asc') rows = rows.slice().reverse();
      const out = paged(req, rows, { min: 1, max: 1000, def: 25 });
      if (out.json.success) delete out.json.result_info;
      return out;
    }
    return fail(404, 7003, `No route for that URI: ${p}`);
  };

  return {
    token: TOKEN,
    accountA: ACCOUNT_A,
    accountB: ACCOUNT_B,
    origin: ORIGIN,
    handler,
    data: () => data,
    // A new zone in account A (with two DNS records and three rulesets), a
    // changed DNS record, a new member, Worker and four R2 buckets in A, five
    // new audit logs in A and two in B.
    advance: () => {
      const now = Date.now();
      const z = zone(COUNTS.zones, now - DAY);
      data.zones.push(z);
      data.dns[z.id] = [dnsRecord(COUNTS.zones, 0, now - DAY), dnsRecord(COUNTS.zones, 1, now - DAY)];
      data.rulesets[z.id] = rulesetsOf(COUNTS.zones, now - DAY, 3);
      data.lbs[z.id] = [];
      const r = data.dns[data.zones[1].id][0];
      Object.assign(r, { content: '203.0.113.7', modified_on: iso(now - HOUR) });
      data.members[ACCOUNT_A].push(member(ACCOUNT_A, COUNTS.membersA));
      data.workers[ACCOUNT_A].push(script(ACCOUNT_A, COUNTS.workersA, now - HOUR));
      for (let k = 0; k < 4; k += 1) data.buckets[ACCOUNT_A].push(bucket(ACCOUNT_A, COUNTS.bucketsA + k, now - HOUR));
      for (let k = 0; k < 5; k += 1) data.audit[ACCOUNT_A].push(auditLog(ACCOUNT_A, 40 * 48 + k, now - (5 - k) * 5 * MINUTE));
      for (let k = 0; k < 2; k += 1) data.audit[ACCOUNT_B].push(auditLog(ACCOUNT_B, 40 * 12 + k, now - (2 - k) * 6 * MINUTE));
    },
  };
};

module.exports = { createCloudflareApi, ORIGIN };
