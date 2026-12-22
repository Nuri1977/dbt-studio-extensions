'use strict';
// Recorded Snapchat Marketing API (v1) for the tests, written from Snapchat's
// API reference: one organization with three ad accounts (in Los Angeles,
// Berlin and UTC time), their campaigns, ad squads, ads and creatives, and
// daily stats, served the way the endpoints answer: { request_status,
// request_id, paging: { next_link }, <entities>: [{ sub_request_status,
// <entity>: {...} }] }, lists paged by cursor with limit 50 to 1,000 (stats
// at most 200 entities a page), the stats endpoint GET /adaccounts/{id}/stats
// with granularity DAY, breakdown campaign or ad, start_time and end_time on
// midnights of the account's time zone, omit_empty, attribution windows,
// spend and conversion values in micro-currency, timeseries_stat →
// breakdown_stats → timeseries; Snapchat's OAuth token endpoint (a refresh
// token for an access token of an hour), and one rate-limit answer (HTTP 429).
// Not captured from a real account.

const DAY = 86400000;
const CLIENT_ID = 'recorded-snap-client';
const CLIENT_SECRET = 'recorded-snap-secret';
const REFRESH_TOKEN = 'recorded-snap-refresh';
const ACCESS_TOKEN = 'recorded-snap-access';
const ORG_ID = '7f1e0000-0000-4000-8000-00000000a001';
const pad = (n, w) => String(n).padStart(w, '0');
const uuid = (kind, a, k) => `${kind}${pad(a, 3)}0000-0000-4000-8000-${pad(k, 12)}`;

// The emulator's own reading of a zone (an independent copy of the idea, so
// the test checks the connector's boundaries rather than reusing them).
const formatters = new Map();
const partsIn = (tz, ms) => {
  if (!formatters.has(tz)) formatters.set(tz, new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  const f = formatters.get(tz);
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` };
};
const midnightOf = (tz, day) => {
  // Search the instant whose local time is 00:00:00 on that day.
  const noonUtc = Date.parse(`${day}T12:00:00Z`);
  for (let h = -36; h <= 36; h += 1) {
    const t = noonUtc + h * 3600000 - 12 * 3600000;
    const p = partsIn(tz, t);
    if (p.day === day && p.time === '00:00:00') return t;
  }
  throw new Error(`no midnight for ${day} in ${tz}`);
};
const offsets = new Map();
const withOffset = (tz, day) => {
  if (offsets.has(`${tz}|${day}`)) return offsets.get(`${tz}|${day}`);
  const t = midnightOf(tz, day);
  const minutes = Math.round((Date.parse(`${day}T00:00:00Z`) - t) / 60000);
  const sign = minutes < 0 ? '-' : '+';
  const text = `${day}T00:00:00.000${sign}${pad(Math.floor(Math.abs(minutes) / 60), 2)}:${pad(Math.abs(minutes) % 60, 2)}`;
  offsets.set(`${tz}|${day}`, text);
  return text;
};
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

// name, currency, zone, [campaigns, delivering, ad squads, ads, delivering ads, creatives]
const ACCOUNTS = [
  ['Rosetta Shop US', 'USD', 'America/Los_Angeles', [30, 12, 80, 1050, 210, 400]],
  ['Rosetta Shop EU', 'EUR', 'Europe/Berlin', [8, 4, 16, 40, 12, 20]],
  ['Rosetta Archive', 'USD', 'UTC', [2, 0, 2, 2, 0, 2]],
];

const createSnapchatAdsApi = () => {
  const now = Date.now();
  let accounts;
  let late;
  let calls;
  const created = (n) => new Date(now - n * DAY).toISOString();

  const campaign = (acc, a, k, delivering, since) => ({
    id: uuid('c', a, k + 1),
    updated_at: created(10 - (k % 5)),
    created_at: created(200 - k),
    name: `${acc.name} campaign ${k + 1}`,
    ad_account_id: acc.id,
    status: delivering ? 'ACTIVE' : 'PAUSED',
    objective: ['WEB_CONVERSION', 'BRAND_AWARENESS', 'APP_INSTALL', 'VIDEO_VIEW'][k % 4],
    start_time: created(180 - k),
    ...(k % 3 === 0 ? { end_time: created(-30) } : {}),
    ...(k % 2 === 0 ? { daily_budget_micro: (50 + k) * 1e6 } : { lifetime_spend_cap_micro: (5000 + k * 10) * 1e6 }),
    buy_model: 'AUCTION',
    delivery_status: delivering ? ['VALID'] : ['INVALID_EFFECTIVE_ACTIVE_FLAG'],
    creation_state: 'PUBLISHED',
    objective_v2_properties: { objective_v2_type: 'SALES' },
    pacing_properties_version: 1,
    delivering,
    since,
  });
  const squad = (acc, a, g, camp) => ({
    id: uuid('d', a, g + 1),
    updated_at: created(9),
    created_at: created(190 - (g % 50)),
    name: `Ad squad ${g + 1} of ${camp.name}`,
    status: camp.status,
    campaign_id: camp.id,
    type: 'SNAP_ADS',
    targeting: { regulated_content: false, geos: [{ country_code: acc.currency === 'EUR' ? 'de' : 'us' }], demographics: [{ min_age: '18' }] },
    placement_v2: { config: 'AUTOMATIC' },
    billing_event: 'IMPRESSION',
    bid_micro: 1500000 + g * 1000,
    bid_strategy: g % 2 ? 'LOWEST_COST_WITH_MAX_BID' : 'AUTO_BID',
    auto_bid: g % 2 === 0,
    target_bid: false,
    daily_budget_micro: (20 + g) * 1e6,
    start_time: created(180),
    optimization_goal: ['PIXEL_PURCHASE', 'IMPRESSIONS', 'SWIPES'][g % 3],
    delivery_constraint: 'DAILY_BUDGET',
    pacing_type: 'STANDARD',
    conversion_window: 'SWIPE_28DAY_VIEW_1DAY',
    delivery_status: camp.delivering ? ['VALID'] : ['INVALID_EFFECTIVE_ACTIVE_FLAG'],
    delivering: camp.delivering,
    since: camp.since,
  });
  const creative = (acc, a, k) => ({
    id: uuid('e', a, k + 1),
    updated_at: created(30),
    created_at: created(210 - (k % 100)),
    name: `Creative ${k + 1}`,
    ad_account_id: acc.id,
    type: k % 4 === 0 ? 'SNAP_AD' : 'WEB_VIEW',
    packaging_status: 'SUCCESS',
    review_status: 'APPROVED',
    shareable: k % 2 === 0,
    headline: `New collection ${k + 1}`,
    brand_name: acc.name,
    call_to_action: k % 4 === 0 ? undefined : 'SHOP_NOW',
    top_snap_media_id: uuid('f', a, k + 1),
    top_snap_crop_position: 'MIDDLE',
    ...(k % 4 === 0 ? {} : { web_view_properties: { url: `https://shop.example.com/p/${k + 1}`, allow_snap_javascript_sdk: false, block_preload: true } }),
    ad_product: 'SNAP_AD',
    render_type: 'STATIC',
  });
  const ad = (acc, a, k, sq, cr) => ({
    id: uuid('a', a, k + 1),
    updated_at: created(5),
    created_at: created(170 - (k % 100)),
    name: `Ad ${k + 1}`,
    ad_squad_id: sq.id,
    creative_id: cr.id,
    status: sq.delivering ? 'ACTIVE' : 'PAUSED',
    type: cr.type === 'WEB_VIEW' ? 'REMOTE_WEBPAGE' : 'SNAP_AD',
    render_type: 'STATIC',
    review_status: k % 97 === 5 ? 'REJECTED' : 'APPROVED',
    ...(k % 97 === 5 ? { review_status_reasons: ['The landing page is not available.'] } : {}),
    delivery_status: sq.delivering ? ['VALID'] : ['INVALID_EFFECTIVE_ACTIVE_FLAG'],
    delivering: sq.delivering,
    since: sq.since,
  });

  const build = () => {
    late = new Map();
    calls = 0;
    accounts = ACCOUNTS.map(([name, currency, timezone, [nc, dc, ns, na, da, ncr]], a) => {
      const acc = {
        id: uuid('b', a, 1),
        updated_at: created(40),
        created_at: created(600),
        name,
        type: 'PARTNER',
        status: 'ACTIVE',
        organization_id: ORG_ID,
        funding_source_ids: [uuid('9', a, 1)],
        currency,
        timezone,
        advertiser: name,
        advertiser_organization_id: ORG_ID,
        billing_center_id: uuid('8', 0, 1),
        billing_type: 'IO',
        agency_representing_client: false,
        client_paying_invoices: false,
      };
      const since = addDays(partsIn(timezone, now).day, -120);
      acc.campaigns = Array.from({ length: nc }, (_, k) => campaign(acc, a, k, k < dc, since));
      acc.adsquads = Array.from({ length: ns }, (_, g) => squad(acc, a, g, acc.campaigns[g < ns / 2 && dc ? g % dc : dc + (g % (nc - dc || 1))] || acc.campaigns[0]));
      const delivering = acc.adsquads.filter((s) => s.delivering);
      const resting = acc.adsquads.filter((s) => !s.delivering);
      acc.creatives = Array.from({ length: ncr }, (_, k) => creative(acc, a, k));
      acc.ads = Array.from({ length: na }, (_, k) => ad(acc, a, k, k < da ? delivering[k % delivering.length] : resting[k % resting.length] || acc.adsquads[0], acc.creatives[k % ncr]));
      return acc;
    });
  };
  build();

  const strip = ({ delivering, since, campaigns, adsquads, ads, creatives, ...rest }) => rest; // eslint-disable-line no-unused-vars
  const requestId = () => `5f${pad(Math.floor(Math.random() * 1e9), 10)}00ff`;
  const error = (status, code, message) => ({ status, json: { request_status: 'ERROR', request_id: requestId(), debug_message: message, display_message: 'We hit a snag while processing that request.', error_code: code } });

  // A list page: cursor is the offset, kept opaque-looking.
  const listPage = (req, path, key, single, list, { min = 50, max = 1000, fallback = 50, extra = {} } = {}) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : fallback;
    if (!(limit >= min && limit <= max)) return error(400, 'E1008', `Invalid limit ${req.query.get('limit')}: it must be between ${min} and ${max}.`);
    const cursor = req.query.get('cursor');
    const offset = cursor ? Number(Buffer.from(cursor, 'base64').toString('utf8').replace('o:', '')) : 0;
    const page = list.slice(offset, offset + limit);
    const more = offset + limit < list.length;
    const next = new URL(`https://adsapi.snapchat.com${path}`);
    for (const [k, v] of req.query) if (k !== 'cursor') next.searchParams.set(k, v);
    next.searchParams.set('cursor', Buffer.from(`o:${offset + limit}`).toString('base64'));
    next.searchParams.set('limit', String(limit));
    return { json: { request_status: 'SUCCESS', request_id: requestId(), paging: more ? { next_link: next.toString() } : {}, ...extra, [key]: page.map((x) => ({ sub_request_status: 'SUCCESS', [single]: x })) } };
  };

  const metrics = (id, day, extraPurchases) => {
    const n = daysBetween('2020-01-01', day);
    const seed = parseInt(id.slice(-4), 10);
    const impressions = 700 + ((seed * 37) % 900) + (n % 11) * 23;
    const swipes = Math.floor(impressions / 45);
    const spendMicro = Math.round(impressions * (2.1 + (seed % 7) / 10) * 1000); // a CPM of about $2-3
    const purchases = extraPurchases + ((n + seed) % 5 === 0 ? 2 : (n + seed) % 3 === 0 ? 1 : 0);
    const views = Math.floor(impressions * 0.55);
    return {
      impressions,
      swipes,
      spend: spendMicro,
      video_views: views,
      screen_time_millis: impressions * 1830,
      quartile_1: Math.floor(views * 0.7),
      quartile_2: Math.floor(views * 0.45),
      quartile_3: Math.floor(views * 0.3),
      view_completion: Math.floor(views * 0.2),
      conversion_purchases: purchases,
      conversion_purchases_value: purchases * 34990000,
      conversion_add_cart: purchases * 3 + (n % 2),
      conversion_start_checkout: purchases * 2,
      conversion_sign_ups: n % 4 === 0 ? 1 : 0,
      conversion_page_views: swipes * 2,
      conversion_view_content: swipes,
      conversion_app_opens: 0,
      conversion_searches: n % 3,
      // Not asked for in these tests; Snapchat answers only the fields asked.
      uniques: Math.floor(impressions * 0.8),
    };
  };

  const stats = (req, acc) => {
    if (req.query.get('granularity') !== 'DAY') return error(400, 'E1001', 'granularity must be one of TOTAL, DAY, HOUR, LIFETIME and DAY is required here.');
    const level = req.query.get('breakdown');
    if (!['campaign', 'ad'].includes(level)) return error(400, 'E1001', `Invalid breakdown ${level} for the ad account stats endpoint.`);
    const fields = String(req.query.get('fields') || 'impressions,spend').split(',');
    for (const w of ['swipe_up_attribution_window', 'view_attribution_window']) if (!req.query.get(w)) return error(400, 'E1001', `${w} is missing in this recording.`);
    const s = req.query.get('start_time');
    const e = req.query.get('end_time');
    const st = Date.parse(s);
    const et = Date.parse(e);
    if (!Number.isFinite(st) || !Number.isFinite(et) || et <= st) return error(400, 'E1002', 'start_time and end_time are required, end_time after start_time.');
    const sp = partsIn(acc.timezone, st);
    const ep = partsIn(acc.timezone, et);
    if (sp.time !== '00:00:00' || ep.time !== '00:00:00') return error(400, 'E1002', `start_time and end_time must be on day boundaries in the ad account's time zone (${acc.timezone}).`);
    const days = daysBetween(sp.day, ep.day);
    if (days > 31) return error(400, 'E1002', 'The time range is too long for a DAY request in this recording (31 days at most).');
    const today = partsIn(acc.timezone, now).day;
    if (ep.day > addDays(today, 1)) return error(400, 'E1002', 'end_time is in the future.');
    const entities = (level === 'campaign' ? acc.campaigns : acc.ads).filter((x) => x.delivering);
    const omit = req.query.get('omit_empty') === 'true';
    const series = [];
    for (const x of entities) {
      const timeseries = [];
      for (let d = sp.day; d < ep.day; d = addDays(d, 1)) {
        const active = d >= x.since && d < today;
        const m = active ? metrics(x.id, d, late.get(`${x.id}|${d}`) || 0) : null;
        timeseries.push({ start_time: withOffset(acc.timezone, d), end_time: withOffset(acc.timezone, addDays(d, 1)), stats: Object.fromEntries(fields.map((f) => [f, m ? m[f] ?? 0 : 0])) });
      }
      if (omit && !timeseries.some((t) => Object.values(t.stats).some((v) => v))) continue; // eslint-disable-line no-continue
      series.push({ id: x.id, type: level.toUpperCase(), granularity: 'DAY', start_time: s, end_time: e, timeseries });
    }
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 200;
    if (!(limit >= 1 && limit <= 200)) return error(400, 'E1008', 'The maximum pagination limit is 200.');
    const cursor = req.query.get('cursor');
    const offset = cursor ? Number(Buffer.from(cursor, 'base64').toString('utf8').replace('o:', '')) : 0;
    const next = new URL(`https://adsapi.snapchat.com${req.path}`);
    for (const [k, v] of req.query) if (k !== 'cursor') next.searchParams.set(k, v);
    next.searchParams.set('cursor', Buffer.from(`o:${offset + limit}`).toString('base64'));
    return {
      json: {
        request_status: 'SUCCESS',
        request_id: requestId(),
        paging: offset + limit < series.length ? { next_link: next.toString() } : {},
        timeseries_stats: [
          {
            sub_request_status: 'SUCCESS',
            timeseries_stat: {
              id: acc.id,
              type: 'AD_ACCOUNT',
              granularity: 'DAY',
              start_time: s,
              end_time: e,
              finalized_data_end_time: withOffset(acc.timezone, addDays(today, -2)),
              conversion_data_processed_end_time: withOffset(acc.timezone, today),
              breakdown_stats: { [level]: series.slice(offset, offset + limit) },
            },
          },
        ],
      },
    };
  };

  const token = (req) => {
    const b = req.body || {};
    if (req.method !== 'POST' || req.path !== '/login/oauth2/access_token') return { status: 404, json: { error: 'not_found' } };
    if (b.grant_type !== 'refresh_token') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'grant_type must be refresh_token here' } };
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'Invalid client credentials' } };
    if (b.refresh_token !== REFRESH_TOKEN) return { status: 400, json: { error: 'invalid_grant', error_description: 'Invalid refresh token' } };
    return { json: { access_token: ACCESS_TOKEN, token_type: 'Bearer', expires_in: 3600, refresh_token: REFRESH_TOKEN, scope: 'snapchat-marketing-api' } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) return error(401, 'E3003', 'Unauthorized: the access token is missing, invalid or expired.');
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '0' }, json: { request_status: 'ERROR', request_id: requestId(), debug_message: 'Too many requests', error_code: 'E3101' } };
    const path = req.path.replace(/^\/v1/, '');
    if (path === '/me/organizations') {
      const withAccounts = req.query.get('with_ad_accounts') === 'true';
      const org = { id: ORG_ID, updated_at: created(100), created_at: created(900), name: 'Rosetta Labs', address_line_1: '1 Example Street', locality: 'Skopje', administrative_district_level_1: 'SK', country: 'MK', postal_code: '1000', type: 'ENTERPRISE' };
      if (withAccounts) Object.assign(org, { state: 'ACTIVE', is_agency: false, accepted_term_version: '8', ad_accounts: accounts.map((x) => ({ id: x.id, updated_at: x.updated_at, created_at: x.created_at, name: x.name, type: x.type, status: x.status, currency: x.currency, timezone: x.timezone, roles: ['reports'] })) });
      return { json: { request_status: 'SUCCESS', request_id: requestId(), organizations: [{ sub_request_status: 'SUCCESS', organization: org }] } };
    }
    let m = /^\/organizations\/([^/]+)\/adaccounts$/.exec(path);
    if (m) {
      if (m[1] !== ORG_ID) return error(403, 'E3002', 'The user has no access to this organization.');
      return listPage(req, req.path, 'adaccounts', 'adaccount', accounts.map(strip), { fallback: 1000 });
    }
    m = /^\/adaccounts\/([^/]+)\/(campaigns|adsquads|ads|creatives|stats)$/.exec(path);
    if (m) {
      const acc = accounts.find((x) => x.id === m[1]);
      if (!acc) return error(403, 'E3002', 'The user has no access to this ad account.');
      if (m[2] === 'stats') return stats(req, acc);
      const single = { campaigns: 'campaign', adsquads: 'adsquad', ads: 'ad', creatives: 'creative' }[m[2]];
      return listPage(req, req.path, m[2], single, acc[m[2]].map(strip));
    }
    return error(404, 'E1404', 'Not found');
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: REFRESH_TOKEN,
    handler,
    token,
    reset: build,
    accountIds: () => accounts.slice(0, 2).map((x) => x.id),
    account: (i) => accounts[i],
    localToday: (i) => partsIn(accounts[i].timezone, now).day,
    addDays,
    daysBetween,
    // In the second account, a new campaign with an ad squad and two ads
    // (and a creative), delivering since yesterday; and 4 late purchases
    // on yesterday for the first ad of the first account.
    advance: () => {
      const acc = accounts[1];
      const yesterday = addDays(partsIn(acc.timezone, now).day, -1);
      const c = campaign(acc, 1, acc.campaigns.length, true, yesterday);
      acc.campaigns.push(c);
      const s = squad(acc, 1, acc.adsquads.length, c);
      acc.adsquads.push(s);
      const cr = creative(acc, 1, acc.creatives.length);
      acc.creatives.push(cr);
      for (let k = 0; k < 2; k += 1) acc.ads.push(ad(acc, 1, acc.ads.length, s, cr));
      const first = accounts[0];
      late.set(`${first.ads[0].id}|${addDays(partsIn(first.timezone, now).day, -1)}`, 4);
    },
    metricsOf: (id, day, extra = 0) => metrics(id, day, extra),
  };
};

module.exports = { createSnapchatAdsApi };
