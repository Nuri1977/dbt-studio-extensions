'use strict';
// Code the Snapchat Ads config cannot say on its own.
//
// readCampaignStats, readAdStats
//   The Marketing API's stats endpoint for one ad account (the slice's
//   parent), GET /adaccounts/{id}/stats with granularity DAY and breakdown
//   campaign (or ad). Snapchat wants start_time and end_time on day
//   boundaries of the ad account's time zone, so the hook works out that
//   zone's offset for each day (summer time included) with Node's own Intl.
//   It reads whole days, from where the read starts to the start of today in
//   the account's zone, in windows of at most 31 days, 200 entities a page
//   (paging.next_link), and makes one record per entity and day, with spend
//   and conversion values turned from micro-currency into the account's
//   currency. Days without any activity are left out.
// snapAccountIds
//   The ad account IDs in a /me/organizations?with_ad_accounts=true answer,
//   for Test source.
// missingAccounts
//   The configured ad account IDs that answer does not have.

const DAY = 86400000;
const WINDOW_DAYS = 31;
const PAGE_LIMIT = 200;

// The metrics asked for. Snapchat counts money in micro-currency
// (1,000,000 = one unit of the account's currency).
const FIELDS = [
  'impressions',
  'swipes',
  'spend',
  'video_views',
  'screen_time_millis',
  'quartile_1',
  'quartile_2',
  'quartile_3',
  'view_completion',
  'conversion_purchases',
  'conversion_purchases_value',
  'conversion_add_cart',
  'conversion_start_checkout',
  'conversion_sign_ups',
  'conversion_page_views',
  'conversion_view_content',
  'conversion_app_opens',
  'conversion_searches',
];
const MICROS = new Set(['spend', 'conversion_purchases_value']);

const formats = new Map();
const formatOf = (tz) => {
  if (!formats.has(tz)) {
    formats.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  }
  return formats.get(tz);
};

// Minutes the zone is ahead of UTC at an instant.
const zoneOffset = (tz, ms) => {
  const p = Object.fromEntries(formatOf(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
};

const offsetText = (minutes) => {
  const sign = minutes < 0 ? '-' : '+';
  const m = Math.abs(minutes);
  return `${sign}${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

// The day (YYYY-MM-DD) it is in a zone at an instant.
const localDay = (tz, ms) => {
  const p = Object.fromEntries(formatOf(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};

// Midnight of a day in a zone, as ISO text with the zone's offset then.
const localMidnight = (tz, day) => {
  const guess = Date.parse(`${day}T00:00:00Z`);
  let offset = zoneOffset(tz, guess);
  const again = zoneOffset(tz, guess - offset * 60000);
  if (again !== offset) offset = again;
  return `${day}T00:00:00.000${offsetText(offset)}`;
};

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

const validZone = (tz) => {
  try {
    formatOf(tz);
    return true;
  } catch (e) {
    return false;
  }
};

const failed = (status) => status !== undefined && status !== null && !/^success$/i.test(String(status));

// One record of a breakdown entity's day.
const rowOf = (level, accountId, entity, slot) => {
  const stats = slot.stats || {};
  const values = FIELDS.map((f) => stats[f]);
  if (!values.some((v) => v !== null && v !== undefined && Number(v) !== 0)) return null;
  const out = { ad_account_id: accountId, [`${level}_id`]: entity.id, date: String(slot.start_time).slice(0, 10), start_time: slot.start_time, end_time: slot.end_time };
  for (const f of FIELDS) {
    const v = stats[f];
    out[f] = v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : MICROS.has(f) ? Number(v) / 1e6 : Number(v);
  }
  return out;
};

const statsReader = (level) =>
  async function* read({ config, start, slice, send, signal, logger }) {
    const account = (slice && slice.parent) || {};
    if (!account.id) return;
    const tz = account.timezone && validZone(account.timezone) ? account.timezone : 'UTC';
    if (account.timezone && tz === 'UTC' && logger && logger.warn) logger.warn(`Snapchat ad account ${account.id} has the time zone "${account.timezone}", which Node does not know; reading days in UTC`);
    const today = localDay(tz, Date.now());
    const first = /^\d{4}-\d{2}-\d{2}/.test(String(start || '')) ? String(start).slice(0, 10) : addDays(today, -90);
    for (let a = first; a < today; a = addDays(a, WINDOW_DAYS)) {
      if (signal && signal.aborted) return;
      const b = addDays(a, WINDOW_DAYS) < today ? addDays(a, WINDOW_DAYS) : today;
      let request = {
        path: `/adaccounts/${encodeURIComponent(account.id)}/stats`,
        query: {
          granularity: 'DAY',
          breakdown: level,
          fields: FIELDS.join(','),
          start_time: localMidnight(tz, a),
          end_time: localMidnight(tz, b),
          swipe_up_attribution_window: config.swipe_up_attribution_window || '28_DAY',
          view_attribution_window: config.view_attribution_window || '1_DAY',
          omit_empty: 'true',
          limit: PAGE_LIMIT,
        },
      };
      let previous = null;
      for (;;) {
        const res = await send(request); // eslint-disable-line no-await-in-loop
        const body = res.body || {};
        if (failed(body.request_status)) throw new Error(`Snapchat answered ${body.request_status} for the stats of ad account ${account.id}: ${body.debug_message || body.display_message || 'no reason given'}`);
        for (const item of body.timeseries_stats || []) {
          if (failed(item.sub_request_status)) throw new Error(`Snapchat could not read the stats of ad account ${account.id}: ${item.sub_request_error_reason || item.sub_request_status}`);
          const stat = item.timeseries_stat || {};
          for (const entity of ((stat.breakdown_stats || {})[level]) || []) {
            for (const slot of entity.timeseries || []) {
              const row = rowOf(level, account.id, entity, slot);
              if (row) yield row;
            }
          }
        }
        const next = body.paging && body.paging.next_link;
        if (!next) break;
        if (next === previous) throw new Error(`Snapchat's next page link for the stats of ad account ${account.id} did not change; stopped to avoid reading the same page forever`);
        previous = next;
        request = { url: next };
      }
    }
  };

// The ad account IDs of a /me/organizations?with_ad_accounts=true answer.
const snapAccountIds = (body) => {
  const ids = [];
  for (const item of (body && body.organizations) || []) for (const account of ((item && item.organization) || {}).ad_accounts || []) if (account && account.id) ids.push(String(account.id));
  return ids;
};

const missingAccounts = (body, wanted) => {
  const have = new Set(snapAccountIds(body));
  return [].concat(wanted || []).filter((id) => !have.has(String(id)));
};

module.exports = {
  readCampaignStats: statsReader('campaign'),
  readAdStats: statsReader('ad'),
  snapAccountIds,
  missingAccounts,
  // Not hooks: for the tests.
  localMidnight,
  localDay,
  zoneOffset,
  FIELDS,
  WINDOW_DAYS,
};
