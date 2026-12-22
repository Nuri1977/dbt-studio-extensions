'use strict';
// Code the TikTok Ads config cannot say on its own. The TikTok API for
// Business answers almost everything with HTTP 200 and a `code` in the body:
// 0 is success, 40100 means the app was throttled (TikTok asks to wait,
// up to five minutes for its per-minute limit), 5xxxx a system error to try
// again, anything else a refusal. The engine retries only HTTP errors, so the
// streams read here, through `call`, which checks the code and waits and
// retries the throttled and system ones. The requests go out the config's way
// (its address, the Access-Token header, HTTP retries).
//
// readAdvertisers   /advertiser/info/ for the configured advertiser IDs
// readCampaigns, readAdGroups, readAds
//                   /campaign/get/, /adgroup/get/, /ad/get/, page by page
//                   (page, page_size up to 1,000) for one advertiser (the slice)
// readCampaignReport, readAdReport
//                   /report/integrated/get/ (BASIC, AUCTION_CAMPAIGN or
//                   AUCTION_AD, by day), in windows of at most 30 days (TikTok's
//                   limit with stat_time_day) from where the read starts to
//                   today, page by page; deleted campaigns and ads included
// tiktokTime        "YYYY-MM-DD HH:MM:SS" (UTC, as TikTok writes times) as ISO

const DAY = 86400000;
const PAGE_SIZE = 1000;
const WINDOW_DAYS = 30;
const BASIC_METRICS = ['spend', 'impressions', 'clicks', 'ctr', 'cpc', 'cpm', 'reach', 'frequency', 'conversion', 'cost_per_conversion', 'conversion_rate', 'video_play_actions', 'video_watched_2s', 'video_watched_6s', 'video_views_p25', 'video_views_p50', 'video_views_p75', 'video_views_p100', 'likes', 'comments', 'shares', 'follows', 'profile_visits'];
const CAMPAIGN_METRICS = ['campaign_name', ...BASIC_METRICS];
const AD_METRICS = ['ad_name', 'adgroup_id', 'adgroup_name', 'campaign_id', 'campaign_name', ...BASIC_METRICS];
const TOKEN_CODES = [40001, 40102, 40104, 40105];

let waits = [10, 60, 300]; // seconds before each retry of a throttled request

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const startOfDay = (value) => {
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T00:00:00Z` : String(value));
  return Number.isFinite(t) ? Math.floor(t / DAY) * DAY : null;
};

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(signal.reason || new Error('aborted'));
    const timer = setTimeout(resolve, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason || new Error('aborted')); }, { once: true });
    return undefined;
  });

const refused = (body) => {
  const error = new Error(`TikTok answered: ${body.message || 'unknown error'} (code ${body.code})`);
  if (TOKEN_CODES.includes(body.code)) error.failureType = 'config_error';
  else if (body.code === 40100 || (body.code >= 50000 && body.code < 60000)) error.failureType = 'transient_error';
  return error;
};

// One request: the answer's data, after waiting out throttling.
async function call(send, path, query, signal) {
  for (let attempt = 0; ; attempt += 1) {
    const res = await send({ path, query }); // eslint-disable-line no-await-in-loop
    const body = res.body || {};
    if (body.code === 0) return body.data || {};
    const again = body.code === 40100 || (body.code >= 50000 && body.code < 60000);
    if (!again || attempt >= waits.length) throw refused(body);
    await sleep(waits[attempt] * 1000, signal); // eslint-disable-line no-await-in-loop
  }
}

// Every page of a list (data.list, data.page_info.total_page).
async function* pages(send, path, query, signal) {
  for (let page = 1; ; page += 1) {
    const data = await call(send, path, { ...query, page, page_size: PAGE_SIZE }, signal); // eslint-disable-line no-await-in-loop
    for (const item of data.list || []) yield item;
    const total = Number((data.page_info || {}).total_page || 0);
    if (page >= total || !(data.list || []).length) return;
  }
}

async function* readAdvertisers({ vars, send, signal }) {
  const ids = vars.advertiser_ids || [];
  for (let i = 0; i < ids.length; i += 100) {
    const data = await call(send, '/advertiser/info/', { advertiser_ids: JSON.stringify(ids.slice(i, i + 100)) }, signal); // eslint-disable-line no-await-in-loop
    for (const advertiser of data.list || []) yield advertiser;
  }
}

const lister = (path) =>
  async function* read({ slice, send, signal }) {
    for await (const item of pages(send, path, { advertiser_id: slice.value }, signal)) yield { advertiser_id: slice.value, ...item };
  };

// A report row: its dimensions and metrics in one record, the metrics that
// are counts or amounts as numbers (TikTok sends them as text).
const flatten = (advertiserId, row) => {
  const out = { advertiser_id: advertiserId, ...(row.dimensions || {}) };
  for (const [k, v] of Object.entries(row.metrics || {})) {
    if (/_(id|name)$/.test(k)) out[k] = v;
    else out[k] = v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
  }
  if (out.stat_time_day) out.stat_date = String(out.stat_time_day).slice(0, 10);
  return out;
};

const reporter = (dataLevel, idDimension, metrics, statusFilter) =>
  async function* read({ start, slice, send, signal }) {
    const today = Math.floor(Date.now() / DAY) * DAY;
    const from = startOfDay(start) ?? today - 90 * DAY;
    for (let a = from; a <= today; a += WINDOW_DAYS * DAY) {
      const b = Math.min(a + (WINDOW_DAYS - 1) * DAY, today);
      const query = {
        advertiser_id: slice.value,
        report_type: 'BASIC',
        data_level: dataLevel,
        dimensions: JSON.stringify([idDimension, 'stat_time_day']),
        metrics: JSON.stringify(metrics),
        start_date: day(a),
        end_date: day(b),
        filtering: JSON.stringify([{ field_name: statusFilter, filter_type: 'IN', filter_value: JSON.stringify(['STATUS_ALL']) }]),
      };
      for await (const row of pages(send, '/report/integrated/get/', query, signal)) yield flatten(slice.value, row);
    }
  };

const tiktokTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return new Date(value * 1000).toISOString();
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(String(value));
  return m ? `${m[1]}T${m[2]}Z` : value;
};

// Not hooks: the tests shorten the waits.
const setRetryWaits = (seconds) => {
  waits = seconds;
};

module.exports = {
  readAdvertisers,
  readCampaigns: lister('/campaign/get/'),
  readAdGroups: lister('/adgroup/get/'),
  readAds: lister('/ad/get/'),
  readCampaignReport: reporter('AUCTION_CAMPAIGN', 'campaign_id', CAMPAIGN_METRICS, 'campaign_status'),
  readAdReport: reporter('AUCTION_AD', 'ad_id', AD_METRICS, 'ad_status'),
  tiktokTime,
  setRetryWaits,
  WINDOW_DAYS,
  BASIC_METRICS,
};
