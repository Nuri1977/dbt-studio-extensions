'use strict';
// Recorded Netlify API (v1) for the tests, written by hand from Netlify's own
// API documentation (docs.netlify.com, "Get started with the Netlify API")
// and its OpenAPI reference (open-api.netlify.com), in the shape they
// document. NOT captured from a real account: every record here is sample
// data made up for the tests.
//
// https://api.netlify.com/api/v1, signed in with "Authorization: Bearer
// <personal access token>"; a wrong or missing token answers 401. Lists are
// plain JSON arrays. Lists that Netlify pages (sites, site deploys, site
// builds, site submissions) take page (from 1) and per_page (at most 100,
// 100 when left out) and put the next and last pages in a Link header
// (rel="next", rel="last"), with no next on the last page. Deploys, builds
// and submissions come newest first. The other lists (teams, members,
// forms, hooks, environment variables, DNS zones and records) come whole.
// Environment variables come WITH their values here, as the API sends them,
// so that the tests can check that no value reaches the warehouse. One 429
// on the way, with Netlify's X-RateLimit-* headers.

const ORIGIN = 'https://api.netlify.com';
const TOKEN = 'nfp_recordedNetlifyToken000000000000000000';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2023-01-01T00:00:00Z');
const COUNTS = { sites: 120, zones: 6 };

const iso = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
const hex = (k, n = 24) => k.toString(16).padStart(n, '0');
const uuid = (prefix, k) => `${prefix}-${hex(k, 4)}-4${hex(k % 4096, 3)}-8${hex(k % 4096, 3)}-${hex(k, 12)}`;
const denied = () => ({ status: 401, json: { code: 401, message: 'Access Denied: your token is not valid' } });
const notFound = () => ({ status: 404, json: { code: 404, message: 'Not Found' } });
const intParam = (req, name, fallback, max = Infinity) => {
  if (!req.query.has(name)) return fallback;
  const v = Number(req.query.get(name));
  return Number.isInteger(v) && v >= 1 ? Math.min(v, max) : null;
};

const ACCOUNTS = [
  { id: hex(0xacc001), name: 'Acme Web Team', slug: 'acme-web', type: 'pro', type_name: 'Pro', members: 12 },
  { id: hex(0xacc002), name: 'Side Projects', slug: 'side-projects', type: 'starter', type_name: 'Starter', members: 3 },
];

const createNetlifyApi = () => {
  let calls = 0;
  // Times are laid out back from when this module was loaded.
  const NOW = Date.now();
  const accountOf = (k) => ACCOUNTS[k % 5 === 4 ? 1 : 0];

  const site = (k) => {
    const a = accountOf(k);
    const name = `site-${String(k).padStart(3, '0')}`;
    return {
      id: uuid('5e7e0000', k),
      state: 'current',
      plan: a.type === 'pro' ? 'nf_team_pro' : 'nf_team_starter',
      name,
      custom_domain: k % 3 === 0 ? `www.example-${k}.com` : null,
      domain_aliases: k % 6 === 0 ? [`example-${k}.com`] : [],
      password: null,
      notification_email: null,
      url: k % 3 === 0 ? `https://www.example-${k}.com` : `https://${name}.netlify.app`,
      ssl_url: k % 3 === 0 ? `https://www.example-${k}.com` : `https://${name}.netlify.app`,
      admin_url: `https://app.netlify.com/sites/${name}`,
      screenshot_url: null,
      created_at: iso(T0 + k * DAY),
      updated_at: iso(NOW - (k + 1) * HOUR),
      user_id: hex(0x5e1),
      session_id: null,
      ssl: k % 3 === 0,
      force_ssl: k % 3 === 0,
      managed_dns: k % 3 === 0,
      deploy_url: `https://main--${name}.netlify.app`,
      published_deploy: { id: hex(k * 1000 + 1), state: 'ready', published_at: iso(NOW - HOUR - k * 7 * MINUTE) },
      account_id: a.id,
      account_name: a.name,
      account_slug: a.slug,
      git_provider: k % 7 === 0 ? null : 'github',
      deploy_hook: k % 7 === 0 ? null : `https://api.netlify.com/hooks/github`,
      capabilities: { title: a.type_name },
      processing_settings: { html: { pretty_urls: true } },
      build_settings: k % 7 === 0 ? {} : { provider: 'github', repo_url: `https://github.com/acme/${name}`, repo_branch: 'main', cmd: 'npm run build', dir: 'dist' },
      id_domain: `${uuid('5e7e0000', k)}.netlify.app`,
      default_hooks_data: { access_token: 'never-read' },
      build_image: 'noble',
      prerender: null,
      functions_region: 'us-east-2',
      prevent_non_git_prod_deploys: false,
    };
  };

  // Site k has 5 + (k % 4) * 40 deploys (5, 45, 85 or 125), one every 6
  // hours back from an hour before now, each site a few minutes apart; the
  // newest deploy of every fifth site is still building.
  const deployCount = (k) => 5 + (k % 4) * 40;
  const deploy = (s, k, j, created, state) => ({
    id: hex(k * 1000 + j + 1),
    site_id: s.id,
    user_id: hex(0x5e1),
    build_id: s.git_provider ? hex(k * 1000 + j + 1 + 0x800000) : null,
    state,
    name: s.name,
    url: s.url,
    ssl_url: s.ssl_url,
    admin_url: s.admin_url,
    deploy_url: `http://${hex(k * 1000 + j + 1)}--${s.name}.netlify.app`,
    deploy_ssl_url: `https://${hex(k * 1000 + j + 1)}--${s.name}.netlify.app`,
    screenshot_url: null,
    review_id: j % 9 === 0 ? 100 + j : null,
    draft: false,
    required: [],
    required_functions: [],
    error_message: state === 'error' ? 'Build script returned non-zero exit code: 2' : null,
    branch: j % 9 === 0 ? `feature-${j}` : 'main',
    commit_ref: s.git_provider ? hex(k * 7919 + j, 40) : null,
    commit_url: s.git_provider ? `https://github.com/acme/${s.name}/commit/${hex(k * 7919 + j, 40)}` : null,
    skipped: null,
    created_at: iso(created),
    updated_at: iso(created + (state === 'building' ? MINUTE : 3 * MINUTE)),
    published_at: state === 'ready' || state === 'old' ? iso(created + 3 * MINUTE) : null,
    title: `Update page ${j}`,
    context: j % 9 === 0 ? 'deploy-preview' : 'production',
    locked: null,
    review_url: j % 9 === 0 ? `https://github.com/acme/${s.name}/pull/${100 + j}` : null,
    framework: 'astro',
    skew_protection_token: 'never-read',
    function_schedules: k % 10 === 0 ? [{ name: 'nightly', cron: '0 3 * * *' }] : [],
    functions_region: 'us-east-2',
  });
  const build = (d, k) => ({ id: d.build_id, deploy_id: d.id, sha: d.commit_ref, done: d.state !== 'building', error: d.error_message, created_at: d.created_at });

  const form = (s, k, f) => ({
    id: hex(k * 10 + f, 40),
    site_id: s.id,
    name: f ? 'newsletter' : 'contact',
    paths: f ? ['/'] : ['/contact'],
    submission_count: 0,
    fields: f ? [{ name: 'email', type: 'email' }] : [{ name: 'name', type: 'text' }, { name: 'email', type: 'email' }, { name: 'message', type: 'textarea' }],
    created_at: iso(T0 + k * DAY + HOUR),
  });
  // Every third site has two forms and 30 + k submissions, one every 3
  // hours back from 90 minutes before now.
  const submission = (s, k, j, created) => {
    const f = s.forms[j % 2];
    return {
      id: hex(0x50b000000 + k * 1000 + j),
      number: j + 1,
      title: null,
      email: `person${j}@example.com`,
      name: `Person ${j}`,
      first_name: 'Person',
      last_name: String(j),
      company: j % 4 ? null : 'Example Ltd',
      summary: `<strong>Person ${j}</strong> Hello`,
      body: 'Hello',
      data: { name: `Person ${j}`, email: `person${j}@example.com`, message: 'Hello', ip: '192.0.2.1', user_agent: 'Mozilla/5.0', referrer: `${s.url}/contact` },
      created_at: iso(created),
      site_url: s.url,
      form_id: f.id,
      form_name: f.name,
    };
  };

  const hook = (s, k, h) => ({
    id: hex(0x400000 + k * 10 + h),
    site_id: s.id,
    form_id: null,
    form_name: null,
    type: h ? 'email' : 'url',
    event: h ? 'deploy_failed' : 'deploy_created',
    data: h ? { email: 'ops@example.com' } : { url: `https://hooks.example.com/netlify/${k}`, signature_secret: 'never-read' },
    disabled: false,
    created_at: iso(T0 + k * DAY + 2 * HOUR),
    updated_at: iso(T0 + k * DAY + 2 * HOUR),
  });

  const envVar = (s, k, e) => ({
    key: ['API_URL', 'NODE_VERSION', 'STRIPE_SECRET_KEY', 'FEATURE_FLAG'][e],
    scopes: e === 2 ? ['functions', 'runtime'] : ['builds', 'functions', 'runtime', 'post-processing'],
    values: e === 0
      ? [{ id: hex(k * 10 + e), value: 'https://api.example.com', context: 'production' }, { id: hex(k * 10 + e + 5), value: 'https://staging.example.com', context: 'deploy-preview' }]
      : [{ id: hex(k * 10 + e), value: e === 2 ? 'sk_live_never-read' : 'secret-value-never-read', context: 'all' }],
    is_secret: e === 2,
    updated_at: iso(T0 + k * DAY + 3 * HOUR),
    updated_by: { id: hex(0x5e1), full_name: 'Ada Example', email: 'ada@example.com', avatar_url: null },
  });

  const zone = (z) => ({
    id: hex(0xd0e000 + z),
    name: `example-${z * 3}.com`,
    errors: [],
    supported_record_types: ['A', 'AAAA', 'ALIAS', 'CAA', 'CNAME', 'MX', 'NS', 'SPF', 'SRV', 'TXT'],
    user_id: hex(0x5e1),
    created_at: iso(T0 + z * DAY),
    updated_at: iso(T0 + z * DAY + HOUR),
    records: [],
    dns_servers: ['dns1.p01.nsone.net', 'dns2.p01.nsone.net'],
    account_id: ACCOUNTS[0].id,
    site_id: uuid('5e7e0000', z * 3),
    account_slug: ACCOUNTS[0].slug,
    account_name: ACCOUNTS[0].name,
    domain: `example-${z * 3}.com`,
    ipv6_enabled: z % 2 === 0,
    dedicated: false,
  });
  const record = (zn, z, r) => ({
    id: hex(0xd0e00000 + z * 100 + r),
    hostname: r ? `r${r}.${zn.name}` : zn.name,
    type: ['NETLIFY', 'A', 'CNAME', 'MX', 'TXT'][r % 5],
    value: ['', '192.0.2.10', `site-${z * 3}.netlify.app`, 'mx.example.net', 'v=spf1 -all'][r % 5],
    ttl: 3600,
    priority: r % 5 === 3 ? 10 : null,
    dns_zone_id: zn.id,
    site_id: zn.site_id,
    flag: null,
    tag: null,
    managed: r % 5 === 0,
  });

  const data = { sites: [], deploys: new Map(), forms: new Map(), submissions: new Map(), hooks: new Map(), env: new Map(), zones: [], records: new Map() };
  const addSite = (k) => {
    const s = site(k);
    data.sites.push(s);
    const deploys = [];
    for (let j = 0; j < deployCount(k); j += 1) {
      const state = j === 0 && k % 5 === 0 ? 'building' : j === 0 ? 'ready' : j % 23 === 0 ? 'error' : 'old';
      deploys.push(deploy(s, k, j, NOW - HOUR - j * 6 * HOUR - k * 7 * MINUTE, state));
    }
    data.deploys.set(s.id, deploys);
    s.forms = k % 3 === 0 ? [form(s, k, 0), form(s, k, 1)] : [];
    data.forms.set(s.id, s.forms);
    const subs = [];
    if (s.forms.length) for (let j = 0; j < 30 + k; j += 1) subs.push(submission(s, k, j, NOW - 90 * MINUTE - j * 3 * HOUR - k * 5 * MINUTE));
    data.submissions.set(s.id, subs);
    data.hooks.set(s.id, k % 4 === 0 ? [hook(s, k, 0), hook(s, k, 1)] : []);
    data.env.set(s.id, [0, 1, 2, 3].map((e) => envVar(s, k, e)));
  };
  for (let k = 0; k < COUNTS.sites; k += 1) addSite(k);
  for (let z = 0; z < COUNTS.zones; z += 1) {
    const zn = zone(z);
    data.zones.push(zn);
    data.records.set(zn.id, Array.from({ length: z === 2 ? 15 : 8 }, (_, r) => record(zn, z, r)));
  }
  const builds = (siteId) => data.deploys.get(siteId).filter((d) => d.build_id).map((d) => build(d));
  const members = (a) => Array.from({ length: a.members }, (_, m) => ({
    id: hex(0x3e3000 + (a === ACCOUNTS[0] ? 0 : 100) + m),
    full_name: `Member ${m}`,
    email: `member${m}@${a.slug}.example.com`,
    avatar: null,
    role: m === 0 ? 'Owner' : m % 4 === 0 ? 'Reviewer' : 'Developer',
  }));

  // A list Netlify pages: page from 1, per_page at most 100, next and last
  // pages in the Link header.
  const paged = (req, rows) => {
    const page = intParam(req, 'page', 1);
    const perPage = intParam(req, 'per_page', 100, 100);
    if (page === null || perPage === null) return { status: 422, json: { code: 422, message: 'Invalid page or per_page' } };
    const last = Math.max(1, Math.ceil(rows.length / perPage));
    const link = (n) => {
      const u = new URL(`${ORIGIN}${req.path}`);
      for (const [k, v] of req.query) u.searchParams.set(k, v);
      u.searchParams.set('page', String(n));
      u.searchParams.set('per_page', String(perPage));
      return u.toString();
    };
    const parts = [];
    if (page < last) parts.push(`<${link(page + 1)}>; rel="next"`);
    if (page > 1) parts.push(`<${link(page - 1)}>; rel="prev"`);
    parts.push(`<${link(last)}>; rel="last"`);
    return { headers: { link: parts.join(', ') }, json: rows.slice((page - 1) * perPage, page * perPage) };
  };
  const newestFirst = (rows) => rows.slice().sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const siteOf = (idOrName) => data.sites.find((s) => s.id === idOrName || s.name === idOrName);
  const publicSite = ({ forms, ...s }) => s;

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return denied();
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'x-ratelimit-limit': '500', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1) }, json: { code: 429, message: 'Rate limit exceeded' } };
    if (req.method !== 'GET') return { status: 405, json: { code: 405, message: 'Method Not Allowed' } };
    const p = req.path.replace(/^\/api\/v1/, '');
    if (p === '/user') return { json: { id: hex(0x5e1), uid: 'u-1', full_name: 'Ada Example', avatar_url: null, email: 'ada@example.com', affiliate_id: null, site_count: data.sites.length, created_at: '2022-05-01T10:00:00Z', last_login: iso(NOW - DAY), login_providers: ['github', 'email'], onboarding_progress: {} } };
    if (p === '/accounts') return { json: ACCOUNTS.map(({ members: n, ...a }) => ({ ...a, capabilities: { sites: { included: 500, used: 100 }, collaborators: { included: 25, used: n } }, billing_name: 'Never read', billing_email: 'billing@example.com', owner_ids: [hex(0x5e1)], roles_allowed: ['Owner', 'Developer', 'Reviewer'], created_at: '2022-05-01T10:00:00Z', updated_at: '2024-02-01T10:00:00Z' })) };
    if (p === '/sites') {
      if (req.query.get('filter') && !['all', 'owner', 'guest'].includes(req.query.get('filter'))) return { status: 422, json: { code: 422, message: 'Invalid filter' } };
      return paged(req, data.sites.map(publicSite));
    }
    if (p === '/dns_zones') return { json: data.zones };
    let m = /^\/dns_zones\/([^/]+)\/dns_records$/.exec(p);
    if (m) return data.records.has(m[1]) ? { json: data.records.get(m[1]) } : notFound();
    if (p === '/hooks') {
      const s = siteOf(req.query.get('site_id'));
      return s ? { json: data.hooks.get(s.id) } : { status: 422, json: { code: 422, message: 'site_id is required' } };
    }
    m = /^\/accounts\/([^/]+)\/env$/.exec(p);
    if (m) {
      const a = ACCOUNTS.find((x) => x.id === m[1] || x.slug === m[1]);
      const s = siteOf(req.query.get('site_id'));
      if (!a) return notFound();
      return { json: s && s.account_id === a.id ? data.env.get(s.id) : [] };
    }
    m = /^\/sites\/([^/]+)\/(deploys|builds|forms|submissions)$/.exec(p);
    if (m) {
      const s = siteOf(decodeURIComponent(m[1]));
      if (!s) return notFound();
      if (m[2] === 'forms') return { json: data.forms.get(s.id).map((f) => ({ ...f, submission_count: data.submissions.get(s.id).filter((x) => x.form_id === f.id).length })) };
      if (m[2] === 'deploys') return paged(req, newestFirst(data.deploys.get(s.id)));
      if (m[2] === 'builds') return paged(req, newestFirst(builds(s.id)));
      if (req.query.get('state') === 'spam') return paged(req, []);
      return paged(req, newestFirst(data.submissions.get(s.id)));
    }
    m = /^\/([a-z0-9-]+)\/members$/.exec(p);
    if (m) {
      const a = ACCOUNTS.find((x) => x.slug === m[1]);
      return a ? { json: members(a) } : notFound();
    }
    return notFound();
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    data: () => data,
    // A new site (with five deploys, all new), three new deploys on site 1,
    // the building deploy of site 0 now ready, two new submissions on site 3
    // and one new DNS record.
    advance: () => {
      const now = Date.now();
      addSite(COUNTS.sites);
      const s1 = data.sites[1];
      const d1 = data.deploys.get(s1.id);
      for (let j = 0; j < 3; j += 1) d1.push(deploy(s1, 1, 1000 + j, now - (3 - j) * 10 * MINUTE, j === 2 ? 'ready' : 'old'));
      const d0 = data.deploys.get(data.sites[0].id)[0];
      Object.assign(d0, { state: 'ready', updated_at: iso(now - 5 * MINUTE), published_at: iso(now - 5 * MINUTE) });
      const s3 = data.sites[3];
      const subs = data.submissions.get(s3.id);
      for (let j = 0; j < 2; j += 1) subs.push(submission(s3, 3, 500 + j, now - (2 - j) * 5 * MINUTE));
      const z0 = data.zones[0];
      data.records.get(z0.id).push(record(z0, 0, 50));
    },
  };
};

module.exports = { createNetlifyApi, ORIGIN };
