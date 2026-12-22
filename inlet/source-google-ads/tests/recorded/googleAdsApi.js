'use strict';
// Recorded Google Ads API (REST) for the tests: Google's OAuth token
// endpoint, customers:listAccessibleCustomers, googleAds:search answering
// the GAQL this connector sends (SELECT ... FROM <resource> [WHERE ...
// segments.date BETWEEN 'a' AND 'b'] [ORDER BY segments.date]) with results
// in the documented JSON shape (camelCase, 64-bit numbers as text, enums as
// names), and googleAdsFields:search for the types of custom query fields.
// Two client accounts and one manager account; daily metrics for every day
// from 2026-10-01 to today. Not captured from a real account.

const CLIENT = { id: 'recorded.apps.googleusercontent.com', secret: 'GOCSPX-recorded', refresh: '1//recorded-refresh', devToken: 'recorded-dev-token' };
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const FIRST_DAY = '2026-10-01';

const CUSTOMERS = [
  { id: '1112223333', descriptiveName: 'Rosetta Shop', currencyCode: 'EUR', timeZone: 'Europe/Skopje', manager: false, testAccount: true, autoTaggingEnabled: true, status: 'ENABLED' },
  { id: '4445556666', descriptiveName: 'Rosetta Brand', currencyCode: 'EUR', timeZone: 'Europe/Skopje', manager: false, testAccount: true, autoTaggingEnabled: false, status: 'ENABLED' },
  { id: '9990001111', descriptiveName: 'Rosetta Manager', currencyCode: 'EUR', timeZone: 'Europe/Skopje', manager: true, testAccount: true, autoTaggingEnabled: false, status: 'ENABLED' },
];

const FIELDS = {
  'search_term_view.search_term': ['STRING', false],
  'search_term_view.status': ['ENUM', false],
  'segments.date': ['DATE', false],
  'metrics.clicks': ['INT64', false],
  'metrics.cost_micros': ['INT64', false],
  'metrics.impressions': ['INT64', false],
  'campaign.id': ['INT64', false],
  'ad_group.id': ['INT64', false],
  'ad_group_ad.ad.final_urls': ['STRING', true],
};

const build = () => {
  const campaigns = [];
  const adGroups = [];
  const ads = [];
  const keywords = [];
  for (const c of CUSTOMERS.filter((x) => !x.manager)) {
    for (let k = 1; k <= 4; k += 1) addCampaign(c.id, Number(`${c.id.slice(0, 3)}00${k}`), k, FIRST_DAY, { campaigns, adGroups, ads, keywords });
  }
  return { campaigns, adGroups, ads, keywords, bump: {} };
};

function addCampaign(customerId, id, k, since, d) {
  const campaign = { customerId, since, campaign: { resourceName: `customers/${customerId}/campaigns/${id}`, id: String(id), name: `Campaign ${k}`, status: k === 4 ? 'PAUSED' : 'ENABLED', servingStatus: 'SERVING', advertisingChannelType: k % 2 ? 'SEARCH' : 'DISPLAY', biddingStrategyType: 'MAXIMIZE_CONVERSIONS', campaignBudget: `customers/${customerId}/campaignBudgets/${id}9` }, campaignBudget: { resourceName: `customers/${customerId}/campaignBudgets/${id}9`, amountMicros: String(k * 10000000) } };
  d.campaigns.push(campaign);
  for (let g = 1; g <= 3; g += 1) {
    const gid = id * 10 + g;
    const adGroup = { customerId, since, campaignRef: campaign.campaign, adGroup: { resourceName: `customers/${customerId}/adGroups/${gid}`, id: String(gid), name: `Ad group ${k}.${g}`, status: 'ENABLED', type: 'SEARCH_STANDARD', cpcBidMicros: String(g * 500000) } };
    d.adGroups.push(adGroup);
    for (let a = 1; a <= 2; a += 1) {
      const aid = gid * 10 + a;
      d.ads.push({ customerId, since, adGroupRef: adGroup.adGroup, campaignRef: campaign.campaign, adGroupAd: { resourceName: `customers/${customerId}/adGroupAds/${gid}~${aid}`, status: 'ENABLED', ad: { id: String(aid), name: `Ad ${aid}`, type: 'RESPONSIVE_SEARCH_AD', finalUrls: [`https://shop.example.com/p/${aid}`] }, policySummary: { approvalStatus: 'APPROVED' } } });
    }
    for (let w = 1; w <= 3; w += 1) {
      const cid = gid * 100 + w;
      d.keywords.push({ customerId, since, adGroupRef: adGroup.adGroup, campaignRef: campaign.campaign, adGroupCriterion: { resourceName: `customers/${customerId}/adGroupCriteria/${gid}~${cid}`, criterionId: String(cid), status: 'ENABLED', negative: false, keyword: { text: `keyword ${w} ${g}`, matchType: ['EXACT', 'PHRASE', 'BROAD'][w - 1] }, qualityInfo: { qualityScore: 5 + w } } });
    }
  }
}

const daysBetween = (start, end) => {
  const out = [];
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += DAY) out.push(iso(t));
  return out;
};

const metricsFor = (seed, day, bump = 0) => {
  const n = (seed * 31 + Number(day.replace(/-/g, '')) * 7) % 997;
  const impressions = 100 + n;
  const clicks = 1 + (n % 37);
  const cost = clicks * (150000 + (n % 13) * 10000);
  return { impressions: String(impressions), clicks: String(clicks), costMicros: String(cost), conversions: (n % 5) * 0.5 + bump, conversionsValue: (n % 5) * 12.5 + bump * 25, allConversions: (n % 5) * 0.5 + bump, interactions: String(clicks), videoViews: '0', ctr: clicks / impressions, averageCpc: cost / clicks };
};

// The rows a resource has in a date range (or, with no range, its entities).
const rowsFor = (d, from, range) => {
  const daily = (list, make) => {
    if (!range) return list.map((e) => make(e, null));
    const out = [];
    for (const day of daysBetween(range.start, range.end)) {
      for (const e of list) if (day >= e.since) out.push(make(e, day));
    }
    return out;
  };
  const seg = (day) => (day ? { segments: { date: day } } : {});
  const met = (seed, day) => (day ? { metrics: metricsFor(seed, day, d.bump[`${seed}|${day}`] || 0) } : {});
  switch (from) {
    case 'customer':
      return CUSTOMERS.map((c) => ({ customerId: c.id, row: { customer: { resourceName: `customers/${c.id}`, ...c } } }));
    case 'campaign':
      return daily(d.campaigns, (e, day) => ({ customerId: e.customerId, row: { campaign: e.campaign, campaignBudget: e.campaignBudget, ...seg(day), ...met(Number(e.campaign.id), day) } }));
    case 'ad_group':
      return daily(d.adGroups, (e, day) => ({ customerId: e.customerId, row: { adGroup: e.adGroup, campaign: e.campaignRef, ...seg(day), ...met(Number(e.adGroup.id), day) } }));
    case 'ad_group_ad':
      return daily(d.ads, (e, day) => ({ customerId: e.customerId, row: { adGroupAd: e.adGroupAd, adGroup: e.adGroupRef, campaign: e.campaignRef, ...seg(day), ...met(Number(e.adGroupAd.ad.id), day) } }));
    case 'ad_group_criterion':
    case 'keyword_view':
      return daily(d.keywords, (e, day) => ({ customerId: e.customerId, row: { adGroupCriterion: e.adGroupCriterion, adGroup: e.adGroupRef, campaign: e.campaignRef, ...(from === 'keyword_view' ? { keywordView: { resourceName: e.adGroupCriterion.resourceName.replace('adGroupCriteria', 'keywordViews') } } : {}), ...seg(day), ...met(Number(e.adGroupCriterion.criterionId), day) } }));
    case 'search_term_view':
      return daily(d.adGroups.flatMap((g) => [1, 2].map((t) => ({ ...g, term: t }))), (e, day) => ({ customerId: e.customerId, row: { searchTermView: { resourceName: `customers/${e.customerId}/searchTermViews/x~${e.adGroup.id}~${e.term}`, searchTerm: `buy thing ${e.term}`, status: 'NONE' }, adGroup: e.adGroup, campaign: e.campaignRef, ...seg(day), ...met(Number(e.adGroup.id) + e.term, day) } }));
    default:
      return null;
  }
};

const camel = (part) => part.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
// Only the selected fields, as the API does (plus each object's resourceName).
const project = (row, paths) => {
  const out = {};
  for (const path of paths) {
    const parts = path.split('.').map(camel);
    let src = row;
    let dst = out;
    for (let i = 0; i < parts.length; i += 1) {
      if (src === undefined || src === null) break;
      if (i === parts.length - 1) {
        if (src[parts[i]] !== undefined) dst[parts[i]] = src[parts[i]];
      } else {
        if (i === 0 && src[parts[0]] && src[parts[0]].resourceName) dst[parts[0]] = dst[parts[0]] || { resourceName: src[parts[0]].resourceName };
        dst[parts[i]] = dst[parts[i]] || {};
        dst = dst[parts[i]];
        src = src[parts[i]];
      }
    }
  }
  return out;
};

const googleError = (code, status, message, errorCode) => ({
  status: code,
  json: { error: { code, message, status, details: errorCode ? [{ '@type': 'type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure', errors: [{ errorCode, message }], requestId: 'recorded' }] : [] } },
});

const createGoogleAdsApi = () => {
  let d = build();
  const tokens = new Set();
  let issued = 0;
  const token = (req) => {
    const b = req.body || {};
    if (b.client_id !== CLIENT.id || b.client_secret !== CLIENT.secret) return { status: 401, json: { error: 'invalid_client', error_description: 'The OAuth client was not found.' } };
    if (b.refresh_token !== CLIENT.refresh) return { status: 400, json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } };
    issued += 1;
    const t = `ya29.recorded${issued}`;
    tokens.add(t);
    return { json: { access_token: t, expires_in: 3599, scope: 'https://www.googleapis.com/auth/adwords', token_type: 'Bearer' } };
  };
  const ads = (req) => {
    const auth = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!tokens.has(auth)) return googleError(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.', { authenticationError: 'OAUTH_TOKEN_INVALID' });
    if (req.headers['developer-token'] !== CLIENT.devToken) return googleError(403, 'PERMISSION_DENIED', 'The developer token is not valid.', { authenticationError: 'DEVELOPER_TOKEN_INVALID' });
    const v = /^\/(v\d+)\//.exec(req.path);
    if (!v) return googleError(404, 'NOT_FOUND', 'Not found');
    if (req.path.endsWith('/customers:listAccessibleCustomers')) return { json: { resourceNames: CUSTOMERS.map((c) => `customers/${c.id}`) } };
    if (req.path.endsWith('/googleAdsFields:search')) {
      const names = [...String(req.body.query).matchAll(/'([^']+)'/g)].map((m) => m[1]);
      return { json: { results: names.filter((n) => FIELDS[n]).map((n) => ({ resourceName: `googleAdsFields/${n}`, name: n, dataType: FIELDS[n][0], isRepeated: FIELDS[n][1] })), totalResultsCount: String(names.length) } };
    }
    const m = /^\/v\d+\/customers\/(\d+)\/googleAds:search$/.exec(req.path);
    if (!m) return googleError(404, 'NOT_FOUND', `No route for ${req.path}`);
    const customer = CUSTOMERS.find((c) => c.id === m[1]);
    if (!customer) return googleError(403, 'PERMISSION_DENIED', "The caller does not have permission", { authorizationError: 'USER_PERMISSION_DENIED' });
    const q = /^SELECT (.+?) FROM ([a-z_]+)(?: WHERE (.+?))?(?: ORDER BY segments\.date)?$/.exec(String(req.body.query || '').trim());
    if (!q) return googleError(400, 'INVALID_ARGUMENT', 'Error in query', { queryError: 'UNEXPECTED_INPUT' });
    const fields = q[1].split(',').map((s) => s.trim());
    const range = /segments\.date BETWEEN '(\d{4}-\d{2}-\d{2})' AND '(\d{4}-\d{2}-\d{2})'/.exec(q[3] || '');
    if (fields.some((f) => f.startsWith('metrics.')) && customer.manager) return googleError(400, 'INVALID_ARGUMENT', 'Metrics cannot be requested for a manager account.', { queryError: 'REQUESTED_METRICS_FOR_MANAGER' });
    if (fields.includes('segments.date') && !range) return googleError(400, 'INVALID_ARGUMENT', 'segments.date in SELECT needs a finite date range.', { queryError: 'EXPECTED_FILTERS_ON_DATE_RANGE' });
    let rows = rowsFor(d, q[2], range ? { start: range[1], end: range[2] } : null);
    if (!rows) return googleError(400, 'INVALID_ARGUMENT', `Unknown resource ${q[2]}`, { queryError: 'BAD_RESOURCE_TYPE_IN_FROM_CLAUSE' });
    rows = rows.filter((r) => r.customerId === customer.id).map((r) => project(r.row, fields));
    // Pages of 10,000 rows, as the API gives.
    const offset = Number(req.body.pageToken || 0);
    const page = rows.slice(offset, offset + 10000);
    return { json: { results: page, fieldMask: fields.map((f) => f.split('.').map(camel).join('.')).join(','), requestId: 'recorded', ...(offset + 10000 < rows.length ? { nextPageToken: String(offset + 10000) } : {}) } };
  };
  return {
    client: CLIENT,
    origins: { 'https://oauth2.googleapis.com': token, 'https://googleads.googleapis.com': ads },
    // Late conversions on yesterday's numbers of campaign 1, and a new campaign that started today.
    advance: () => {
      const today = iso(Date.now());
      const yesterday = iso(Date.now() - DAY);
      d.bump[`${d.campaigns[0].campaign.id}|${yesterday}`] = 2;
      addCampaign(CUSTOMERS[0].id, 111009, 9, today, d);
    },
    // How many rows a stream has from start to end, for the test's numbers.
    count: (from, start, end) => rowsFor(d, from, start ? { start, end } : null).length,
    reset: () => {
      d = build();
    },
    CUSTOMERS,
  };
};

module.exports = { createGoogleAdsApi, CLIENT };
