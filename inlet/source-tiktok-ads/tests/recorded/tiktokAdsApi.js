'use strict';
// Recorded TikTok API for Business (v1.3) for the tests, written from TikTok's
// API reference: two advertisers with campaigns, ad groups and ads, and daily
// basic reports by campaign and by ad, served the way the endpoints answer:
// HTTP 200 with { code, message, request_id, data } (code 0 on success),
// /advertiser/info/ with advertiser_ids as a JSON list, /campaign/get/,
// /adgroup/get/ and /ad/get/ with advertiser_id, page and page_size (at most
// 1,000) and data.page_info, /report/integrated/get/ with report_type BASIC,
// data_level, dimensions and metrics as JSON lists, start_date and end_date
// (at most 30 days with stat_time_day), filtering and paging, metrics as text,
// the Access-Token header (a wrong token answered with code 40105) and one
// throttled answer (code 40100). Not captured from a real account.

const TOKEN = 'recorded-tiktok-token';
const DAY = 86400000;
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const time = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const pad = (n, w) => String(n).padStart(w, '0');

// id, name, currency, time zone, [campaigns, delivering, ad groups, delivering, ads, delivering]
const ADVERTISERS = [
  ['7300000000000000001', 'Rosetta Shop US', 'USD', 'America/Los_Angeles', [25, 10, 60, 20, 150, 40]],
  ['7300000000000000002', 'Rosetta Shop EU', 'EUR', 'Europe/Berlin', [8, 4, 15, 8, 30, 10]],
  ['7300000000000000003', 'Rosetta Archive', 'USD', 'UTC', [2, 0, 2, 0, 2, 0]],
];
const ok = (data) => ({ json: { code: 0, message: 'OK', request_id: `2026${pad(Math.floor(Math.random() * 1e9), 12)}`, data } });
const fail = (code, message) => ({ json: { code, message, request_id: '20260000000000000000', data: {} } });
const jsonList = (text) => {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v : null;
  } catch (e) {
    return null;
  }
};

const createTikTokAdsApi = () => {
  const today = Math.floor(Date.now() / DAY) * DAY;
  let advertisers;
  let late;
  let calls = 0;

  const campaign = (adv, a, k, delivering, since) => ({
    campaign_id: `18${a}${pad(0, 10)}${pad(k + 1, 6)}`,
    advertiser_id: adv.advertiser_id,
    campaign_name: `${adv.name} campaign ${k + 1}`,
    objective_type: ['TRAFFIC', 'WEB_CONVERSIONS', 'VIDEO_VIEWS', 'REACH'][k % 4],
    campaign_type: 'REGULAR_CAMPAIGN',
    campaign_automation_type: 'MANUAL',
    budget: 500 + k * 25,
    budget_mode: k % 2 ? 'BUDGET_MODE_DAY' : 'BUDGET_MODE_TOTAL',
    operation_status: delivering ? 'ENABLE' : 'DISABLE',
    secondary_status: delivering ? 'CAMPAIGN_STATUS_ENABLE' : 'CAMPAIGN_STATUS_DISABLE',
    is_smart_performance_campaign: false,
    is_search_campaign: false,
    is_new_structure: true,
    roas_bid: 0,
    deep_bid_type: null,
    create_time: time(today - 150 * DAY + k * 3600000),
    modify_time: time(today - 20 * DAY + k * 3600000),
    delivering,
    since,
  });
  const adGroup = (adv, a, g, camp) => ({
    adgroup_id: `17${a}${pad(0, 10)}${pad(g + 1, 6)}`,
    advertiser_id: adv.advertiser_id,
    campaign_id: camp.campaign_id,
    campaign_name: camp.campaign_name,
    adgroup_name: `Ad group ${g + 1} of ${camp.campaign_name}`,
    placement_type: 'PLACEMENT_TYPE_NORMAL',
    placements: ['PLACEMENT_TIKTOK'],
    location_ids: ['6252001'],
    budget: 100 + g,
    budget_mode: 'BUDGET_MODE_DAY',
    schedule_type: 'SCHEDULE_FROM_NOW',
    schedule_start_time: time(today - 150 * DAY),
    schedule_end_time: null,
    optimization_goal: 'CLICK',
    optimization_event: null,
    billing_event: 'CPC',
    bid_type: 'BID_TYPE_NO_BID',
    bid_price: 0,
    conversion_bid_price: 0,
    pacing: 'PACING_MODE_SMOOTH',
    operation_status: camp.operation_status,
    secondary_status: camp.delivering ? 'ADGROUP_STATUS_DELIVERY_OK' : 'ADGROUP_STATUS_CAMPAIGN_DISABLE',
    create_time: time(today - 140 * DAY + g * 60000),
    modify_time: time(today - 10 * DAY + g * 60000),
    delivering: camp.delivering,
    since: camp.since,
  });
  const ad = (adv, a, k, group) => ({
    ad_id: `16${a}${pad(0, 10)}${pad(k + 1, 6)}`,
    advertiser_id: adv.advertiser_id,
    campaign_id: group.campaign_id,
    campaign_name: group.campaign_name,
    adgroup_id: group.adgroup_id,
    adgroup_name: group.adgroup_name,
    ad_name: `Ad ${k + 1}`,
    ad_format: 'SINGLE_VIDEO',
    ad_text: k % 5 ? `Shop the new collection ${k + 1}` : '',
    call_to_action: 'SHOP_NOW',
    landing_page_url: `https://shop.example.com/p/${k + 1}`,
    display_name: adv.name,
    identity_id: `69${pad(a, 17)}`,
    identity_type: 'CUSTOMIZED_USER',
    video_id: `v10044g50000${pad(k, 8)}`,
    image_ids: [`ad-site-i18n-sg/${pad(k, 10)}`],
    operation_status: group.delivering ? 'ENABLE' : 'DISABLE',
    secondary_status: group.delivering ? 'AD_STATUS_DELIVERY_OK' : 'AD_STATUS_CAMPAIGN_DISABLE',
    create_time: time(today - 130 * DAY + k * 60000),
    modify_time: time(today - 5 * DAY + k * 60000),
    delivering: group.delivering,
    since: group.since,
  });

  const build = () => {
    late = new Map();
    calls = 0;
    advertisers = ADVERTISERS.map(([id, name, currency, timezone, [nc, dc, ng, dg, na, da]], a) => {
      const adv = { advertiser_id: id, name, company: 'Rosetta Labs', currency, timezone, display_timezone: timezone, status: 'STATUS_ENABLE', role: 'ROLE_ADVERTISER', advertiser_account_type: 'AUCTION', country: currency === 'EUR' ? 'DE' : 'US', industry: '290101', industry_id: '290101', language: 'en', balance: 1250.5 - a * 100, owner_bc_id: '7200000000000000001', create_time: Math.floor((today - 500 * DAY) / 1000), description: '', email: null, address: null, telephone_number: null, cellphone_number: null, license_no: '', license_url: '', rejection_reason: '', contacter: null };
      adv.campaigns = Array.from({ length: nc }, (_, k) => campaign(adv, a, k, k < dc, today - 120 * DAY));
      adv.adgroups = Array.from({ length: ng }, (_, g) => adGroup(adv, a, g, g < dg ? adv.campaigns[g % dc] : adv.campaigns[dc + (g % (nc - dc))]));
      adv.ads = Array.from({ length: na }, (_, k) => ad(adv, a, k, k < da ? adv.adgroups[k % dg] : adv.adgroups[dg + (k % (ng - dg))]));
      return adv;
    });
  };
  build();

  const strip = ({ delivering, since, campaigns, adgroups, ads, ...rest }) => rest; // eslint-disable-line no-unused-vars
  const pageOf = (req, list) => {
    const page = Number(req.query.get('page') || 1);
    const size = Number(req.query.get('page_size') || 10);
    if (!(size >= 1 && size <= 1000)) return fail(40002, 'page_size: Value must be between 1 and 1000.');
    return ok({ list: list.slice((page - 1) * size, page * size), page_info: { page, page_size: size, total_number: list.length, total_page: Math.ceil(list.length / size) } });
  };

  const metrics = (id, d, isAd) => {
    const n = Math.round(d / DAY);
    const seed = Number(String(id).slice(-4));
    const impressions = 900 + seed * 13 + (n % 9) * 31;
    const clicks = Math.floor(impressions / 60);
    const spend = clicks * (isAd ? 0.42 : 0.47);
    const conversion = (late.get(`${id}|${d}`) || 0) + ((n + seed) % 4 === 0 ? 2 : (n + seed) % 3 === 0 ? 1 : 0);
    const views = Math.floor(impressions * 0.6);
    return {
      spend: spend.toFixed(2),
      impressions: String(impressions),
      clicks: String(clicks),
      ctr: ((clicks / impressions) * 100).toFixed(2),
      cpc: (spend / clicks).toFixed(2),
      cpm: ((spend / impressions) * 1000).toFixed(2),
      reach: String(Math.floor(impressions * 0.8)),
      frequency: '1.25',
      conversion: String(conversion),
      cost_per_conversion: conversion ? (spend / conversion).toFixed(2) : '0.00',
      conversion_rate: ((conversion / clicks) * 100).toFixed(2),
      video_play_actions: String(views),
      video_watched_2s: String(Math.floor(views * 0.7)),
      video_watched_6s: String(Math.floor(views * 0.4)),
      video_views_p25: String(Math.floor(views * 0.5)),
      video_views_p50: String(Math.floor(views * 0.3)),
      video_views_p75: String(Math.floor(views * 0.2)),
      video_views_p100: String(Math.floor(views * 0.1)),
      likes: String(n % 7),
      comments: String(n % 3),
      shares: String(n % 2),
      follows: '0',
      profile_visits: String(n % 5),
    };
  };

  const report = (req, adv) => {
    if (req.query.get('report_type') !== 'BASIC') return fail(40002, 'report_type: Missing data for required field.');
    const level = req.query.get('data_level');
    const dims = jsonList(req.query.get('dimensions'));
    const wanted = jsonList(req.query.get('metrics'));
    if (!dims || !wanted) return fail(40002, 'dimensions/metrics: Not a valid list.');
    const idDim = { AUCTION_CAMPAIGN: 'campaign_id', AUCTION_AD: 'ad_id' }[level];
    if (!idDim || !dims.includes(idDim) || !dims.includes('stat_time_day')) return fail(40002, 'dimensions: The dimensions do not match the data_level.');
    const start = Date.parse(`${req.query.get('start_date')}T00:00:00Z`);
    const end = Date.parse(`${req.query.get('end_date')}T00:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return fail(40002, 'start_date/end_date: Invalid date range.');
    if ((end - start) / DAY + 1 > 30) return fail(40002, 'The time span between start_date and end_date cannot exceed 30 days when stat_time_day is used as a dimension.');
    const filtering = req.query.get('filtering') ? jsonList(req.query.get('filtering')) : [];
    if (filtering === null) return fail(40002, 'filtering: Not a valid list.');
    const entities = level === 'AUCTION_CAMPAIGN' ? adv.campaigns : adv.ads;
    const rows = [];
    for (let d = start; d <= Math.min(end, today); d += DAY) {
      for (const e of entities) {
        if (!e.delivering || d < e.since) continue; // eslint-disable-line no-continue
        const all = { ...metrics(e[idDim], d, level === 'AUCTION_AD'), campaign_name: e.campaign_name, ad_name: e.ad_name, adgroup_id: e.adgroup_id, adgroup_name: e.adgroup_name, campaign_id: e.campaign_id };
        rows.push({ dimensions: { [idDim]: e[idDim], stat_time_day: `${day(d)} 00:00:00` }, metrics: Object.fromEntries(wanted.map((m) => [m, all[m] ?? null])) });
      }
    }
    return pageOf(req, rows);
  };

  const handler = (req) => {
    if (req.headers['access-token'] !== TOKEN) return fail(40105, 'Access token is incorrect or has been revoked.');
    calls += 1;
    if (calls === 5) return fail(40100, 'Too many requests. Please retry in some time.');
    const path = req.path.replace('/open_api/v1.3', '');
    if (path === '/advertiser/info/') {
      const ids = jsonList(req.query.get('advertiser_ids'));
      if (!ids || !ids.length || ids.length > 100) return fail(40002, 'advertiser_ids: Length must be between 1 and 100.');
      const fields = jsonList(req.query.get('fields') || '[]') || [];
      const list = advertisers.filter((x) => ids.includes(x.advertiser_id)).map(strip).map((x) => (fields.length ? Object.fromEntries(Object.entries(x).filter(([k]) => fields.includes(k) || k === 'advertiser_id')) : x));
      return ok({ list });
    }
    const adv = advertisers.find((x) => x.advertiser_id === req.query.get('advertiser_id'));
    if (!adv) return fail(40001, 'No permission to operate advertiser.');
    if (path === '/campaign/get/') return pageOf(req, adv.campaigns.map(strip));
    if (path === '/adgroup/get/') return pageOf(req, adv.adgroups.map(strip));
    if (path === '/ad/get/') return pageOf(req, adv.ads.map(strip));
    if (path === '/report/integrated/get/') return report(req, adv);
    return { status: 404, json: { code: 40007, message: 'The requested URL was not found.' } };
  };

  return {
    token: TOKEN,
    handler,
    reset: build,
    day: (n) => day(today + n * DAY),
    advertiserIds: () => advertisers.slice(0, 2).map((x) => x.advertiser_id),
    // In the second advertiser, a new campaign with an ad group and two ads,
    // delivering from today; and 4 late conversions on yesterday for the
    // first ad of the first advertiser.
    advance: () => {
      const adv = advertisers[1];
      const c = campaign(adv, 1, adv.campaigns.length, true, today);
      adv.campaigns.push(c);
      const g = adGroup(adv, 1, adv.adgroups.length, c);
      adv.adgroups.push(g);
      for (let k = 0; k < 2; k += 1) adv.ads.push(ad(adv, 1, adv.ads.length, g));
      late.set(`${advertisers[0].ads[0].ad_id}|${today - DAY}`, 4);
    },
    firstAdId: () => advertisers[0].ads[0].ad_id,
    metricsOf: (id, n, isAd) => metrics(id, today + n * DAY, isAd),
  };
};

module.exports = { createTikTokAdsApi };
