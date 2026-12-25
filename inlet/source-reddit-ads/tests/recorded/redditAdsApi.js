'use strict';
// Recorded Reddit Ads API (v3) for the tests, written by hand in the shape of
// Reddit's Ads API reference (ads-api.reddit.com/docs/v3); NOT captured from
// a real account. Every name in it is made up.
//
// POST https://www.reddit.com/api/v1/access_token (Basic auth with the app's
// ID and secret, a web form with grant_type refresh_token) gives an access
// token sent as "Authorization: Bearer"; calls need a User-Agent. Lists take
// page.size and answer { data, pagination: { next_url } }. POST
// /ad_accounts/<id>/reports takes { data: { breakdowns, fields, starts_at,
// ends_at, time_zone_id } } (whole hours, ends_at not included) and answers
// { data: { metrics }, pagination }. Money is in micro-units. Errors are
// { error: { code, message } }; one 429 on the way.

const OAUTH = 'https://www.reddit.com';
const ORIGIN = 'https://ads-api.reddit.com';
const CLIENT_ID = 'reddit-recorded-id';
const CLIENT_SECRET = 'reddit-recorded-secret';
const REFRESH = 'reddit-recorded-refresh';
const ACCOUNT = 'a2_recorded1';
const TOKEN = 'reddit_recorded_token';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();
const fail = (status, message) => ({ status, json: { error: { code: status, message } } });

const createRedditAdsApi = () => {
  let calls = 0;
  let late = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const base = { ad_account_id: ACCOUNT, configured_status: 'ACTIVE', effective_status: 'ACTIVE', created_at: iso(MIDNIGHT - 100 * DAY), modified_at: iso(MIDNIGHT - 10 * DAY) };
  const campaigns = Array.from({ length: 6 }, (_, k) => ({ id: `c${k}`, name: `Campaign ${k}`, ...base, configured_status: k < 3 ? 'ACTIVE' : 'PAUSED', objective: 'CLICKS', funding_instrument_id: 'fi1', spend_cap: 500000000, goal_type: 'LIFETIME_SPEND', goal_value: 100000000, is_campaign_budget_optimization: false }));
  const groups = Array.from({ length: 12 }, (_, k) => ({ id: `g${k}`, name: `Ad group ${k}`, campaign_id: `c${k % 6}`, ...base, bid_strategy: 'MAXIMIZE_VOLUME', bid_value: null, goal_type: 'DAILY_SPEND', goal_value: 10000000, optimization_goal: 'CLICKS', start_time: iso(MIDNIGHT - 60 * DAY), end_time: null, targeting: { geolocations: ['US'] } }));
  const ads = Array.from({ length: 24 }, (_, k) => ({ id: `ad${k}`, name: `Ad ${k}`, ad_group_id: `g${k % 12}`, campaign_id: `c${k % 6}`, ...base, type: 'IMAGE', post_id: `t3_p${k}`, click_url: `https://shop.example/?ad=${k}` }));
  // The three active campaigns ran each day of the last 60 days and today.
  const metric = (t, k) => ({ date: iso(t).slice(0, 10), campaign_id: `c${k}`, impressions: 1000 + k, clicks: 20 + k + (t === MIDNIGHT ? late : 0), spend: 5000000, ecpm: 5000000, cpc: 250000, ctr: 0.02, video_started: 0, conversion_purchase_total_items: k });

  const list = (req, rows) => {
    const size = Number(req.query.get('page.size') || 50);
    const at = Number(req.query.get('page.token') || 0);
    const next = new URLSearchParams(req.query);
    next.set('page.token', String(at + size));
    return { json: { data: rows.slice(at, at + size), pagination: { next_url: at + size < rows.length ? `${ORIGIN}${req.path}?${next}` : null } } };
  };

  const oauth = (req) => {
    const b = req.body || {};
    if (req.headers.authorization !== `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`) return { status: 401, json: { message: 'Unauthorized', error: 401 } };
    if (b.grant_type !== 'refresh_token' || b.refresh_token !== REFRESH) return { status: 400, json: { error: 'invalid_grant' } };
    return { json: { access_token: TOKEN, token_type: 'bearer', expires_in: 86400, scope: 'adsread' } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'Unauthorized');
    if (!/rosetta-inlet/.test(req.headers['user-agent'] || '')) return fail(429, 'Too many requests (no User-Agent)');
    calls += 1;
    if (calls === 3) return { headers: { 'retry-after': '1' }, ...fail(429, 'Too many requests') };
    const p = req.path.replace(/^\/api\/v3/, '');
    if (p === `/ad_accounts/${ACCOUNT}`) return { json: { data: { id: ACCOUNT, name: 'Recorded account', currency: 'USD', time_zone_id: 'GMT' } } };
    if (p === `/ad_accounts/${ACCOUNT}/campaigns`) return list(req, campaigns);
    if (p === `/ad_accounts/${ACCOUNT}/ad_groups`) return list(req, groups);
    if (p === `/ad_accounts/${ACCOUNT}/ads`) return list(req, ads);
    if (p === `/ad_accounts/${ACCOUNT}/reports` && req.method === 'POST') {
      const d = (req.body && req.body.data) || {};
      const from = Date.parse(d.starts_at);
      const to = Date.parse(d.ends_at);
      if (!/T\d\d:00:00Z$/.test(d.starts_at || '') || !/T\d\d:00:00Z$/.test(d.ends_at || '') || !(from < to)) return fail(400, 'starts_at and ends_at must be whole hours, starts_at first');
      if (!(d.breakdowns || []).includes('DATE')) return fail(400, 'breakdowns must include DATE');
      const metrics = [];
      for (let t = Math.max(from, MIDNIGHT - 60 * DAY); t < Math.min(to, MIDNIGHT + DAY); t += DAY) for (let k = 0; k < 3; k += 1) metrics.push(metric(t, k));
      return { json: { data: { metrics }, pagination: { next_url: null } } };
    }
    return fail(404, 'Not found');
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: REFRESH,
    account: ACCOUNT,
    handlers: { [OAUTH]: oauth, [ORIGIN]: handler },
    // Today's clicks go up.
    advance: () => { late = 5; },
  };
};

module.exports = { createRedditAdsApi };
