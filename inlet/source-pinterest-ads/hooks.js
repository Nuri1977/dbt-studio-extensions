'use strict';
// Code the Pinterest Ads config cannot say on its own.
//
// pinterestAuth     the sign-in with a refresh token. Pinterest's token
//                   endpoint (POST /v5/oauth/token) takes the app ID and secret
//                   as Basic auth, and answers every refresh with a new access
//                   token (30 days) and a new continuous refresh token (60 days
//                   from that refresh); the one sent may not work again. The
//                   engine's oauth_refresh sends the app's credentials in the
//                   form and keeps no new refresh token, so this hook keeps the
//                   newest one in Studio's keystore (in memory when there is
//                   none), under a name made from the app ID and the refresh
//                   token the user pasted, and uses it on the next sync.
//                   Pasting a new refresh token starts again from that one.
// readCampaignAnalytics, readAdGroupAnalytics, readAdAnalytics
//                   daily analytics of one ad account (the slice). Pinterest
//                   wants the campaign, ad group or ad IDs in the request, at
//                   most 250 at a time, so these list the account's campaigns,
//                   ad groups or ads (active, paused and archived; drafts never
//                   ran) page by page (bookmark), then ask for analytics 250 IDs
//                   at a time from where the read starts to today (one request:
//                   Pinterest goes back at most 90 days, and a request may span
//                   90 days). The requests go out the config's way.
// micros            an amount in micro-units of the account's currency (what
//                   Pinterest calls MICRO_DOLLAR) as an amount
// missingAccounts   the configured ad account IDs not in a list of accounts

const crypto = require('node:crypto');

const TOKEN_URL = 'https://api.pinterest.com/v5/oauth/token';
const DAY = 86400000;
const MAX_IDS = 250;
const MAX_DAYS_BACK = 89;
const ANALYZED = ['ACTIVE', 'PAUSED', 'ARCHIVED'];

let keystore = null;
const memory = new Map(); // newest refresh tokens when there is no keystore
const sessions = new Map(); // access tokens, by the same name

const nameOf = (credentials) => `inlet-pinterest-ads-${crypto.createHash('sha256').update(`${String(credentials.client_id).trim()}|${String(credentials.refresh_token).trim()}`).digest('hex').slice(0, 32)}`;

const stored = async (name) => {
  if (keystore) return (await keystore.getCredential(name)) || null;
  return memory.get(name) || null;
};
const store = async (name, token) => {
  if (keystore) await keystore.setCredential(name, token);
  else memory.set(name, token);
};

const refused = (error) => {
  const body = error.body || {};
  const detail = body.message || body.error_description || body.error || '';
  const out = new Error(`Pinterest refused the sign-in${detail ? `: ${String(detail).replace(/[.\s]+$/, '')}` : ` (${error.status})`}. Check the app ID and secret key, or authorize the app again and paste the new refresh token.`);
  out.status = error.status;
  out.failureType = 'config_error';
  return out;
};

const exchange = (http, c, refreshToken) =>
  http.request({
    method: 'POST',
    url: TOKEN_URL,
    form: { grant_type: 'refresh_token', refresh_token: refreshToken },
    headers: { authorization: `Basic ${Buffer.from(`${String(c.client_id).trim()}:${String(c.client_secret).trim()}`).toString('base64')}`, accept: 'application/json' },
    retries: 2,
    errorText: (status, body) => (body && (body.message || body.error_description || body.error)) || '',
  });

// auth hook: { headers } with a Bearer access token.
const pinterestAuth = async (scope, { http }) => {
  const c = scope.config.credentials || {};
  const pasted = String(c.refresh_token || '').trim();
  const name = nameOf(c);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: `Bearer ${session.token}` } };
  const newest = (await stored(name)) || pasted;
  let res;
  try {
    res = await exchange(http, c, newest);
  } catch (error) {
    if (error.status !== 400 && error.status !== 401) throw error;
    // A kept token that no longer works: try the pasted one once.
    if (newest === pasted) throw refused(error);
    try {
      res = await exchange(http, c, pasted);
    } catch (again) {
      if (again.status === 400 || again.status === 401) throw refused(again);
      throw again;
    }
  }
  const body = res.body || {};
  if (body.refresh_token && body.refresh_token !== newest) await store(name, body.refresh_token);
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 3600) - 60) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const startOfDay = (value) => {
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T00:00:00Z` : String(value));
  return Number.isFinite(t) ? Math.floor(t / DAY) * DAY : null;
};

// Every item of a list, page by page.
async function* list(send, path, query) {
  let bookmark = null;
  for (;;) {
    const res = await send({ path, query: { ...query, page_size: MAX_IDS, ...(bookmark ? { bookmark } : {}) } }); // eslint-disable-line no-await-in-loop
    const body = res.body || {};
    for (const item of body.items || []) yield item;
    if (!body.bookmark || body.bookmark === bookmark) return;
    bookmark = body.bookmark;
  }
}

const windows = (config) => ({
  click_window_days: String(config.click_window_days ?? 30),
  engagement_window_days: String(config.engagement_window_days ?? 30),
  view_window_days: String(config.view_window_days ?? 1),
  conversion_report_time: config.conversion_report_time || 'TIME_OF_AD_ACTION',
});

// entity: the list path and the analytics IDs parameter; extra(item) the
// columns the analytics rows get from the listed entity.
const analytics = (entity, idParam, extra) =>
  async function* read({ config, vars, start, slice, send }) {
    const account = slice.parent.id;
    const today = Math.floor(Date.now() / DAY) * DAY;
    const from = Math.max(startOfDay(start) ?? today - MAX_DAYS_BACK * DAY, today - MAX_DAYS_BACK * DAY);
    const items = [];
    for await (const item of list(send, `/ad_accounts/${account}/${entity}`, { entity_statuses: ANALYZED, order: 'ASCENDING' })) items.push(item);
    const byId = new Map(items.map((item) => [String(item.id), item]));
    for (let i = 0; i < items.length; i += MAX_IDS) {
      const res = await send({ // eslint-disable-line no-await-in-loop
        path: `/ad_accounts/${account}/${entity}/analytics`,
        query: {
          start_date: day(from),
          end_date: day(today),
          [idParam]: items.slice(i, i + MAX_IDS).map((item) => String(item.id)),
          columns: vars.columns,
          granularity: 'DAY',
          ...windows(config),
        },
      });
      for (const row of Array.isArray(res.body) ? res.body : []) {
        const id = row.CAMPAIGN_ID ?? row.AD_GROUP_ID ?? row.AD_ID;
        yield { ...extra(byId.get(String(id)) || {}), ...row };
      }
    }
  };

const micros = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) / 1e6 : null;
};

const missingAccounts = (items, wanted) => {
  if (!wanted || !wanted.length) return null;
  const have = new Set((items || []).map((a) => String(a.id)));
  const missing = wanted.filter((id) => !have.has(String(id)));
  return missing.length ? missing.join(', ') : null;
};

// Not hooks: main.js passes Studio's keystore; tests forget access tokens.
const useKeystore = (service) => {
  keystore = service && typeof service.getCredential === 'function' && typeof service.setCredential === 'function' ? service : null;
};
const forgetAccessTokens = () => sessions.clear();

module.exports = {
  pinterestAuth,
  readCampaignAnalytics: analytics('campaigns', 'campaign_ids', () => ({})),
  readAdGroupAnalytics: analytics('ad_groups', 'ad_group_ids', (g) => ({ campaign_id: g.campaign_id })),
  readAdAnalytics: analytics('ads', 'ad_ids', (a) => ({ ad_group_id: a.ad_group_id, campaign_id: a.campaign_id })),
  micros,
  missingAccounts,
  useKeystore,
  forgetAccessTokens,
  nameOf,
  MAX_IDS,
};
