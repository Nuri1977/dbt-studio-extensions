'use strict';
// Recorded Pinterest API v5 for the tests, written from Pinterest's API
// reference (REST API 5.x, https://api.pinterest.com/v5): three ad accounts
// (one shared and not asked for), their campaigns, ad groups and ads, and
// daily analytics of ad accounts, campaigns, ad groups and ads, served the way
// the endpoints answer: lists as { items, bookmark } with page_size (at most
// 250) and bookmark, entity_statuses (ACTIVE and PAUSED when not given) as a
// repeated parameter; analytics as a JSON array of rows with upper-case
// columns (DATE, CAMPAIGN_ID / AD_GROUP_ID / AD_ID / AD_ACCOUNT_ID and the
// metrics asked for in `columns`), start_date at most 90 days back, at most
// 90 days per request, at most 250 IDs (campaign_ids and ad_group_ids
// required), granularity and attribution windows checked; amounts in
// micro-units of the account currency. The token endpoint takes the app ID and
// secret as Basic auth and answers each refresh with a new access token and a
// new continuous refresh token, after which the one sent no longer works.
// Errors are Pinterest's { code, message } with one 429. Not captured from a
// real account.

const CLIENT_ID = '1500000';
const CLIENT_SECRET = 'recorded-pinterest-secret';
const REFRESH_TOKEN = 'pinr.recorded-pinterest-refresh-0';
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const COLUMNS = new Set('SPEND_IN_MICRO_DOLLAR,TOTAL_IMPRESSION,IMPRESSION_1,IMPRESSION_2,TOTAL_CLICKTHROUGH,CLICKTHROUGH_1,CLICKTHROUGH_2,OUTBOUND_CLICK_1,CTR,CPC_IN_MICRO_DOLLAR,CPM_IN_MICRO_DOLLAR,TOTAL_ENGAGEMENT,ENGAGEMENT_1,ENGAGEMENT_2,REPIN_1,REPIN_2,TOTAL_CONVERSIONS,TOTAL_CHECKOUT,TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR,TOTAL_PAGE_VISIT,TOTAL_SIGNUP,TOTAL_LEAD,TOTAL_ADD_TO_CART,TOTAL_WEB_SESSIONS,TOTAL_VIDEO_3SEC_VIEWS,TOTAL_VIDEO_MRC_VIEWS,TOTAL_VIDEO_P100_COMPLETE,PAID_IMPRESSION,SPEND_IN_DOLLAR'.split(','));
const STATUSES = ['ACTIVE', 'PAUSED', 'ARCHIVED', 'DRAFT', 'DELETED_DRAFT'];
const WINDOWS = ['0', '1', '7', '14', '30', '60'];

// id, name, currency, campaigns (by status)
const ACCOUNTS = [
  ['549755885175', 'Rosetta Demo Shop', 'USD', ['ACTIVE', 'ACTIVE', 'ACTIVE', 'PAUSED', 'ARCHIVED', 'DRAFT']],
  ['549755885176', 'Rosetta EU', 'EUR', ['ACTIVE', 'PAUSED']],
  ['549755885177', 'Agency shared account', 'USD', ['ACTIVE']],
];

const bookmarkOf = (offset) => Buffer.from(`o:${offset}`).toString('base64');
const offsetOf = (b) => {
  if (!b) return 0;
  const m = /^o:(\d+)$/.exec(Buffer.from(b, 'base64').toString());
  return m ? Number(m[1]) : null;
};
const error = (status, code, message) => ({ status, json: { code, message } });
const many = (query, name) => query.getAll(name).flatMap((v) => v.split(',')).filter(Boolean);

const createPinterestAdsApi = () => {
  const today = Math.floor(Date.now() / DAY) * DAY;
  const t = (ms) => Math.floor(ms / 1000);
  let accounts;
  let late; // late conversions added by advance(): "id|day" -> conversions
  let calls;
  let refreshTokens; // the refresh tokens that work
  let accessTokens;
  let issued;

  // The last day an entity of this status delivered (null: never).
  const until = (status) => ({ ACTIVE: today, PAUSED: today - 20 * DAY, ARCHIVED: today - 70 * DAY }[status] ?? null);

  const build = () => {
    late = new Map();
    calls = 0;
    issued = 0;
    refreshTokens = new Set([REFRESH_TOKEN]);
    accessTokens = new Set();
    accounts = ACCOUNTS.map(([id, name, currency, statuses], a) => {
      const acc = {
        id,
        name,
        owner: { id: '1074109516586526000', username: a === 2 ? 'agency-owner' : 'rosetta-demo' },
        country: a === 1 ? 'DE' : 'US',
        currency,
        permissions: a === 2 ? ['ANALYST'] : ['OWNER'],
        created_time: t(today - (500 - a) * DAY),
        updated_time: t(today - 30 * DAY),
        time_zone: a === 1 ? 'Europe/Berlin' : 'America/New_York',
      };
      acc.campaigns = statuses.map((status, k) => ({
        id: `626${a}000${String(k + 1).padStart(5, '0')}`,
        ad_account_id: id,
        name: `${name} campaign ${k + 1}`,
        status,
        lifetime_spend_cap: k % 2 ? 500000000 : null,
        daily_spend_cap: k % 2 ? null : 25000000 + k * 1000000,
        order_line_id: null,
        tracking_urls: null,
        start_time: t(today - 150 * DAY),
        end_time: status === 'ARCHIVED' ? t(today - 70 * DAY) : null,
        is_flexible_daily_budgets: false,
        is_automated_campaign: false,
        default_ad_group_budget_in_micro_currency: null,
        created_time: t(today - 160 * DAY + k * DAY),
        updated_time: t(today - 10 * DAY),
        type: 'CAMPAIGN',
        is_campaign_budget_optimization: k === 0,
        summary_status: { ACTIVE: 'RUNNING', PAUSED: 'PAUSED', ARCHIVED: 'ARCHIVED', DRAFT: 'DRAFT' }[status],
        objective_type: ['WEB_CONVERSION', 'CONSIDERATION', 'AWARENESS', 'CATALOG_SALES', 'VIDEO_VIEW', 'WEB_SESSIONS'][k % 6],
        is_performance_plus: false,
      }));
      acc.adGroups = [];
      acc.ads = [];
      const groupsPer = a === 0 ? 2 : 1;
      for (const c of acc.campaigns) {
        for (let g = 0; g < groupsPer; g += 1) {
          const group = {
            id: `627${c.id.slice(3)}${g}`,
            ad_account_id: id,
            campaign_id: c.id,
            name: `${c.name} group ${g + 1}`,
            status: c.status,
            budget_in_micro_currency: 10000000 * (g + 1),
            bid_in_micro_currency: g ? 1500000 : null,
            optimization_goal_metadata: {},
            budget_type: 'DAILY',
            start_time: c.start_time,
            end_time: c.end_time,
            targeting_spec: { GEO: [acc.country], LOCALE: ['en-US'], AGE_BUCKET: ['25-34', '35-44'] },
            lifetime_frequency_cap: -1,
            tracking_urls: null,
            auto_targeting_enabled: true,
            placement_group: 'ALL',
            pacing_delivery_type: 'STANDARD',
            billable_event: c.objective_type === 'AWARENESS' ? 'IMPRESSION' : 'CLICKTHROUGH',
            bid_strategy_type: g ? 'MAX_BID' : 'AUTOMATIC_BID',
            created_time: c.created_time + DAY / 1000,
            updated_time: c.updated_time,
            type: 'adgroup',
            summary_status: c.summary_status,
          };
          acc.adGroups.push(group);
          // Archived groups hold many old ads, so the account has more than 250.
          const nAds = a === 0 ? (c.status === 'ARCHIVED' ? 110 : 5) : 3;
          for (let k = 0; k < nAds; k += 1) acc.ads.push(ad(acc, c, group, k));
        }
      }
      return acc;
    });
  };

  const ad = (acc, c, group, k, since) => ({
    id: `687${group.id.slice(3)}${String(k).padStart(3, '0')}`,
    ad_group_id: group.id,
    campaign_id: c.id,
    ad_account_id: acc.id,
    pin_id: `110${group.id.slice(3)}${String(k).padStart(3, '0')}`,
    name: `Ad ${k + 1} of ${group.name}`,
    status: group.status,
    creative_type: k % 3 === 2 ? 'VIDEO' : 'REGULAR',
    destination_url: `https://shop.rosetta-demo.example/p/${k + 1}`,
    click_tracking_url: null,
    view_tracking_url: null,
    android_deep_link: null,
    ios_deep_link: null,
    customizable_cta_type: k % 2 ? 'SHOP_NOW' : null,
    grid_click_type: 'CLOSEUP',
    is_pin_deleted: false,
    is_removable: false,
    lead_form_id: null,
    tracking_urls: null,
    rejected_reasons: [],
    rejection_labels: [],
    review_status: group.status === 'DRAFT' ? 'PENDING' : 'APPROVED',
    summary_status: group.summary_status,
    type: 'pinpromotion',
    created_time: group.created_time + 2 * DAY / 1000 + k,
    updated_time: group.updated_time,
    deliversFrom: since ?? today - 120 * DAY,
  });

  build();

  const strip = ({ campaigns, adGroups, ads, deliversFrom, ...rest }) => rest; // eslint-disable-line no-unused-vars
  const page = (req, items) => {
    const size = Number(req.query.get('page_size') || 25);
    if (!(size >= 1 && size <= 250)) return error(400, 1, `Invalid parameters: page_size must be between 1 and 250`);
    const offset = offsetOf(req.query.get('bookmark'));
    if (offset === null) return error(400, 1, 'Invalid bookmark');
    const slice = items.slice(offset, offset + size);
    return { json: { items: slice.map(strip), bookmark: offset + size < items.length ? bookmarkOf(offset + size) : null } };
  };

  // One entity on one day, the metrics asked for (video ones only for video ads).
  const metrics = (id, day, columns, video) => {
    const d = Math.round(day / DAY);
    const n = Number(String(id).slice(-5));
    const paid = 800 + (n % 89) * 6 + (d % 13) * 9;
    const earned = Math.floor(paid / 9);
    const clicks = Math.floor(paid / 40);
    const spend = clicks * 610000 + (n % 17) * 10000;
    const conversions = (late.get(`${id}|${day}`) || 0) + ((d + n) % 4 === 0 ? 2 : (d + n) % 3 === 0 ? 1 : 0);
    const all = {
      SPEND_IN_MICRO_DOLLAR: spend,
      SPEND_IN_DOLLAR: spend / 1e6,
      PAID_IMPRESSION: paid,
      TOTAL_IMPRESSION: paid + earned,
      IMPRESSION_1: paid,
      IMPRESSION_2: earned,
      TOTAL_CLICKTHROUGH: clicks + 2,
      CLICKTHROUGH_1: clicks,
      CLICKTHROUGH_2: 2,
      OUTBOUND_CLICK_1: Math.floor(clicks * 0.7),
      CTR: clicks / paid,
      CPC_IN_MICRO_DOLLAR: clicks ? spend / clicks : 0,
      CPM_IN_MICRO_DOLLAR: (spend / paid) * 1000,
      TOTAL_ENGAGEMENT: clicks + 9,
      ENGAGEMENT_1: clicks + 6,
      ENGAGEMENT_2: 3,
      REPIN_1: d % 5,
      REPIN_2: d % 2,
      TOTAL_CONVERSIONS: conversions,
      TOTAL_CHECKOUT: conversions,
      TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR: conversions * 42500000,
      TOTAL_PAGE_VISIT: Math.floor(clicks * 0.6),
      TOTAL_SIGNUP: (d + n) % 9 === 0 ? 1 : 0,
      TOTAL_LEAD: 0,
      TOTAL_ADD_TO_CART: Math.floor(conversions * 1.5),
      TOTAL_WEB_SESSIONS: Math.floor(clicks * 0.65),
      ...(video ? { TOTAL_VIDEO_3SEC_VIEWS: paid >> 2, TOTAL_VIDEO_MRC_VIEWS: paid >> 3, TOTAL_VIDEO_P100_COMPLETE: paid >> 5 } : {}),
    };
    return Object.fromEntries(Object.entries(all).filter(([k]) => columns.includes(k)));
  };

  const analytics = (req, acc, level) => {
    const start = Date.parse(`${req.query.get('start_date')}T00:00:00Z`);
    const end = Date.parse(`${req.query.get('end_date')}T00:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return error(400, 1, 'Invalid parameters: start_date and end_date are required (YYYY-MM-DD)');
    if (start < today - 90 * DAY) return error(400, 1, 'Invalid parameters: start_date cannot be more than 90 days back from today');
    if (end < start) return error(400, 1, 'Invalid parameters: end_date must be on or after start_date');
    if (end - start > 90 * DAY) return error(400, 1, 'Invalid parameters: end_date cannot be more than 90 days past start_date');
    if (req.query.get('granularity') !== 'DAY') return error(400, 1, 'Invalid parameters: granularity');
    for (const w of ['click_window_days', 'engagement_window_days', 'view_window_days']) if (req.query.has(w) && !WINDOWS.includes(req.query.get(w))) return error(400, 1, `Invalid parameters: ${w}`);
    if (req.query.has('conversion_report_time') && !['TIME_OF_AD_ACTION', 'TIME_OF_CONVERSION'].includes(req.query.get('conversion_report_time'))) return error(400, 1, 'Invalid parameters: conversion_report_time');
    if (req.query.getAll('columns').length !== 1) return error(400, 1, 'Invalid parameters: columns is a comma-separated string');
    const columns = req.query.get('columns').split(',');
    const unknown = columns.filter((c) => !COLUMNS.has(c));
    if (unknown.length || !columns.length) return error(400, 1, `Invalid parameters: unknown columns ${unknown.join(',')}`);
    const days = [];
    for (let day = start; day <= Math.min(end, today); day += DAY) days.push(day);
    if (level === 'account') {
      return { json: days.map((day) => ({ AD_ACCOUNT_ID: acc.id, DATE: iso(day), ...metrics(acc.id, day, columns, false) })) };
    }
    const param = { campaigns: 'campaign_ids', ad_groups: 'ad_group_ids', ads: 'ad_ids' }[level];
    const ids = many(req.query, param);
    if (!ids.length && level !== 'ads') return error(400, 1, `Invalid parameters: ${param} is required`);
    if (ids.length > 250) return error(400, 1, `Invalid parameters: at most 250 ${param}`);
    const list = { campaigns: acc.campaigns, ad_groups: acc.adGroups, ads: acc.ads }[level];
    const key = { campaigns: 'CAMPAIGN_ID', ad_groups: 'AD_GROUP_ID', ads: 'AD_ID' }[level];
    const rows = [];
    for (const id of ids) {
      const e = list.find((x) => x.id === id);
      if (!e) return error(404, 2, `${level === 'ads' ? 'Ad' : level === 'ad_groups' ? 'Ad group' : 'Campaign'} ${id} not found`);
      const last = until(e.status);
      for (const day of days) {
        if (last === null || day > last || day < (e.deliversFrom ?? today - 120 * DAY)) continue; // eslint-disable-line no-continue
        rows.push({ [key]: id, DATE: iso(day), ...metrics(id, day, columns, level === 'ads' && e.creative_type === 'VIDEO') });
      }
    }
    return { json: rows };
  };

  const token = (req) => {
    const b = req.body || {};
    if (req.headers.authorization !== `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`) return error(401, 2, 'Authentication failed.');
    if (b.client_secret || b.client_id) return error(400, 1, 'Client credentials go in the Authorization header');
    if (b.grant_type !== 'refresh_token') return error(400, 1, 'Invalid parameters: grant_type');
    if (!refreshTokens.has(b.refresh_token)) return error(400, 283, 'The refresh token is invalid, expired or was already used');
    refreshTokens.delete(b.refresh_token);
    issued += 1;
    const access = `pina.recorded-pinterest-access-${issued}`;
    const refresh = `pinr.recorded-pinterest-refresh-${issued}`;
    accessTokens.add(access);
    refreshTokens.add(refresh);
    return { json: { access_token: access, refresh_token: refresh, response_type: 'refresh_token', token_type: 'bearer', expires_in: 2592000, refresh_token_expires_in: 5184000, refresh_token_expires_at: t(Date.now()) + 5184000, scope: 'ads:read,user_accounts:read' } };
  };

  const handler = (req) => {
    if (req.path === '/v5/oauth/token' && req.method === 'POST') return token(req);
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    if (!bearer || !accessTokens.has(bearer[1])) return error(401, 2, 'Authentication failed.');
    calls += 1;
    if (calls === 9) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 8, message: 'You have exceeded your rate limit. Try again later.' } };
    if (req.path === '/v5/ad_accounts') return page(req, accounts);
    const m = /^\/v5\/ad_accounts\/(\d+)(?:\/(campaigns|ad_groups|ads))?\/?(analytics)?$/.exec(req.path);
    const acc = m && accounts.find((a) => a.id === m[1]);
    if (!acc) return error(404, 2, 'AdAccount not found.');
    if (m[3]) return analytics(req, acc, m[2] || 'account');
    if (!m[2]) return { json: strip(acc) };
    const statuses = many(req.query, 'entity_statuses');
    if (statuses.some((s) => !STATUSES.includes(s))) return error(400, 1, 'Invalid parameters: entity_statuses');
    const wanted = statuses.length ? statuses : ['ACTIVE', 'PAUSED'];
    const list = { campaigns: acc.campaigns, ad_groups: acc.adGroups, ads: acc.ads }[m[2]].filter((x) => wanted.includes(x.status));
    return page(req, list);
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: REFRESH_TOKEN,
    handler,
    reset: build,
    today: iso(today),
    day: (n) => iso(today + n * DAY),
    accountIds: () => accounts.map((a) => a.id),
    validRefreshTokens: () => [...refreshTokens],
    issued: () => issued,
    // A new ad in the second account's active ad group, which delivers from
    // today; and 3 late conversions on yesterday for the first campaign of the
    // first account.
    advance: () => {
      const acc = accounts[1];
      const group = acc.adGroups[0];
      const c = acc.campaigns.find((x) => x.id === group.campaign_id);
      acc.ads.push(ad(acc, c, group, acc.ads.length + 10, today));
      late.set(`${accounts[0].campaigns[0].id}|${today - DAY}`, 3);
    },
    metricsOf: (id, n, columns) => metrics(id, today + n * DAY, columns, false),
    firstCampaignId: () => accounts[0].campaigns[0].id,
  };
};

module.exports = { createPinterestAdsApi };
