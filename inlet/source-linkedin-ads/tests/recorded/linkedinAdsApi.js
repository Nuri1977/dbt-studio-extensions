'use strict';
// Recorded LinkedIn Marketing API for the tests, written from LinkedIn's
// API reference (versioned REST API under /rest, Rest.li protocol 2.0): three
// ad accounts (one canceled), their campaign groups, campaigns and creatives,
// and daily analytics by campaign and by creative, served the way the
// endpoints answer: the adAccounts, adCampaignGroups and adCampaigns search
// finders and the creatives criteria finder with pageSize and pageToken
// (metadata.nextPageToken), search=(status:(values:List(...))) on groups and
// campaigns, X-RestLi-Method: FINDER on creatives (pageSize at most 100), the
// adAnalytics analytics finder with pivot, timeGranularity=DAILY,
// dateRange=(start:(year:,month:,day:),end:(...)), accounts=List(urn...) and
// fields (not paged, at most 15,000 elements), the LinkedIn-Version and
// X-Restli-Protocol-Version headers, an access token from a refresh token at
// www.linkedin.com/oauth/v2/accessToken, refused tokens as LinkedIn's JSON
// errors, and one 429. Not captured from a real account.

const CLIENT_ID = 'recorded-linkedin-client';
const CLIENT_SECRET = 'recorded-linkedin-secret';
const REFRESH_TOKEN = 'recorded-linkedin-refresh-token';
const ACCESS_TOKEN = 'recorded-linkedin-access-token';
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

// id, name, currency, status, groups, campaigns (by status), creatives, active creatives (the first n)
const ACCOUNTS = [
  [508000001, 'Rosetta Demo Ads', 'USD', 'ACTIVE', 3, ['ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'PAUSED', 'COMPLETED', 'DRAFT', 'ARCHIVED'], 230, 60],
  [508000002, 'Rosetta EU', 'EUR', 'ACTIVE', 2, ['ACTIVE', 'ACTIVE', 'ACTIVE', 'PAUSED', 'CANCELED'], 20, 10],
  [508000003, 'Old agency account', 'USD', 'CANCELED', 1, ['COMPLETED', 'ARCHIVED'], 4, 0],
];
const OTHER_STATUSES = ['PAUSED', 'ARCHIVED', 'DRAFT', 'CANCELED'];

const token = (offset) => Buffer.from(`offset:${offset}`).toString('base64url');
const offsetOf = (t) => {
  if (!t) return 0;
  const m = /^offset:(\d+)$/.exec(Buffer.from(t, 'base64url').toString());
  return m ? Number(m[1]) : null;
};
const error = (status, code, message, extra = {}) => ({ status, json: { status, code, message, ...extra } });

// Rest.li 2.0 values: List(a,b) and (start:(year:..,month:..,day:..),end:(...)).
const restliList = (text) => {
  const m = /^List\((.*)\)$/.exec(text || '');
  return m ? m[1].split(',').filter(Boolean) : null;
};
const restliRange = (text) => {
  const m = /^\(start:\(year:(\d+),month:(\d+),day:(\d+)\)(?:,end:\(year:(\d+),month:(\d+),day:(\d+)\))?\)$/.exec(text || '');
  if (!m) return null;
  const start = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const end = m[4] ? Date.UTC(Number(m[4]), Number(m[5]) - 1, Number(m[6])) : Math.floor(Date.now() / DAY) * DAY;
  return { start, end };
};

const createLinkedInAdsApi = () => {
  const today = Math.floor(Date.now() / DAY) * DAY;
  let accounts;
  let late; // late conversions added by advance(): "id|day" -> conversions
  let calls = 0;

  const stamps = (ms) => ({ created: { actor: 'urn:li:person:recA1b2C3', time: ms }, lastModified: { actor: 'urn:li:unknown:0', time: ms + 3 * DAY } });
  const campaign = (acc, group, id, status, k, since) => ({
    id,
    name: `${acc.name} campaign ${k + 1}`,
    account: `urn:li:sponsoredAccount:${acc.id}`,
    campaignGroup: `urn:li:sponsoredCampaignGroup:${group.id}`,
    status,
    type: k % 4 === 3 ? 'TEXT_AD' : 'SPONSORED_UPDATES',
    costType: k % 2 ? 'CPM' : 'CPC',
    dailyBudget: { amount: String(50 + k * 10), currencyCode: acc.currency },
    unitCost: { amount: (5 + k / 4).toFixed(2), currencyCode: acc.currency },
    runSchedule: { start: today - 200 * DAY + k * DAY, ...(status === 'COMPLETED' ? { end: today - 150 * DAY } : {}) },
    locale: { country: 'US', language: 'en' },
    objectiveType: ['WEBSITE_VISIT', 'LEAD_GENERATION', 'BRAND_AWARENESS', 'WEBSITE_CONVERSIONS'][k % 4],
    offsiteDeliveryEnabled: k % 3 === 0,
    audienceExpansionEnabled: false,
    optimizationTargetType: 'NONE',
    creativeSelection: 'OPTIMIZED',
    targetingCriteria: { include: { and: [{ or: { 'urn:li:adTargetingFacet:locations': ['urn:li:geo:103644278'] } }] } },
    servingStatuses: status === 'ACTIVE' ? ['RUNNABLE'] : ['STOPPED'],
    changeAuditStamps: stamps(today - 200 * DAY + k * DAY),
    version: { versionTag: String(k + 1) },
    associatedEntity: 'urn:li:organization:2414183',
    test: false,
    deliversFrom: since,
  });
  const creative = (acc, camp, id, status, k) => ({
    id: `urn:li:sponsoredCreative:${id}`,
    account: `urn:li:sponsoredAccount:${acc.id}`,
    campaign: `urn:li:sponsoredCampaign:${camp.id}`,
    content: { reference: `urn:li:share:7${String(id).padStart(18, '0')}` },
    intendedStatus: status,
    isServing: status === 'ACTIVE' && camp.status === 'ACTIVE',
    servingHoldReasons: status === 'ACTIVE' && camp.status === 'ACTIVE' ? [] : ['STOPPED'],
    isTest: false,
    review: status === 'DRAFT' ? null : { status: 'APPROVED', rejectionReasons: [] },
    name: `Creative ${k + 1} of ${camp.name}`,
    ...(camp.objectiveType === 'LEAD_GENERATION' ? { leadgenCallToAction: { destination: `urn:li:adForm:${900000 + (id % 7)}`, label: 'APPLY' } } : {}),
    createdAt: camp.changeAuditStamps.created.time + DAY,
    createdBy: 'urn:li:person:recA1b2C3',
    lastModifiedAt: camp.changeAuditStamps.created.time + 2 * DAY,
    lastModifiedBy: 'urn:li:person:recA1b2C3',
    deliversFrom: camp.deliversFrom,
  });

  const build = () => {
    late = new Map();
    calls = 0;
    accounts = ACCOUNTS.map(([id, name, currency, status, ng, statuses, nc, nActive], a) => {
      const acc = { id, name, currency, type: 'BUSINESS', status, reference: 'urn:li:organization:2414183', test: false, servingStatuses: status === 'ACTIVE' ? ['RUNNABLE'] : ['STOPPED'], notifiedOnCampaignOptimization: true, notifiedOnCreativeApproval: true, notifiedOnCreativeRejection: true, notifiedOnEndOfCampaign: true, changeAuditStamps: stamps(today - 400 * DAY + a * DAY), version: { versionTag: '3' } };
      acc.groups = Array.from({ length: ng }, (_, k) => ({
        id: 610000001 + a * 10 + k,
        name: `${name} group ${k + 1}`,
        account: `urn:li:sponsoredAccount:${id}`,
        status: k === ng - 1 && ng > 2 ? 'ARCHIVED' : 'ACTIVE',
        test: false,
        backfilled: k === 0,
        runSchedule: { start: today - 300 * DAY },
        ...(k === 1 ? { totalBudget: { amount: '60000.00', currencyCode: currency } } : {}),
        objectiveType: 'WEBSITE_VISIT',
        servingStatuses: ['RUNNABLE'],
        changeAuditStamps: stamps(today - 300 * DAY + k * DAY),
      }));
      acc.campaigns = statuses.map((s, k) => campaign(acc, acc.groups[k % ng], 140000001 + a * 100 + k, s, k, today - 120 * DAY));
      acc.creatives = Array.from({ length: nc }, (_, k) => creative(acc, acc.campaigns[k % acc.campaigns.length], 300000001 + a * 100000 + k, k < nActive ? 'ACTIVE' : OTHER_STATUSES[k % 4], k));
      return acc;
    });
  };
  build();

  const strip = ({ deliversFrom, groups, campaigns, creatives, ...rest }) => rest; // eslint-disable-line no-unused-vars
  const page = (req, list, max) => {
    const size = Number(req.query.get('pageSize') || 100);
    if (size > max) return error(400, 'INVALID_VALUE_FOR_FIELD', `pageSize ${size} is more than the maximum ${max}`);
    const offset = offsetOf(req.query.get('pageToken'));
    if (offset === null) return error(400, 'INVALID_PARAM', 'Invalid pageToken');
    const items = list.slice(offset, offset + size);
    return { json: { elements: items.map(strip), metadata: { nextPageToken: offset + size < list.length ? token(offset + size) : null } } };
  };
  const statusesOf = (req) => {
    const m = /^\(status:\(values:(List\([A-Z_,]*\))\)\)$/.exec(req.query.get('search') || '');
    return m ? restliList(m[1]) : null;
  };

  // A delivering campaign or creative on one day: { impressions, clicks, ... }.
  const metrics = (acc, id, day) => {
    const d = Math.round(day / DAY);
    const impressions = 300 + (id % 97) * 4 + (d % 11) * 7;
    const clicks = Math.floor(impressions / 35);
    const cost = clicks * 3.71 + (id % 13) / 100;
    const conversions = (late.get(`${id}|${day}`) || 0) + ((d + id) % 5 === 0 ? 2 : (d + id) % 3 === 0 ? 1 : 0);
    return {
      impressions,
      clicks,
      landingPageClicks: Math.floor(clicks * 0.8),
      costInLocalCurrency: cost.toFixed(5),
      costInUsd: (acc.currency === 'EUR' ? cost * 1.08 : cost).toFixed(5),
      totalEngagements: clicks + (d % 4),
      reactions: d % 4,
      comments: d % 2,
      shares: d % 3 === 0 ? 1 : 0,
      follows: 0,
      externalWebsiteConversions: conversions,
      externalWebsitePostClickConversions: conversions,
      externalWebsitePostViewConversions: 0,
      conversionValueInLocalCurrency: (conversions * 40).toFixed(2),
      oneClickLeads: (d + id) % 7 === 0 ? 1 : 0,
      oneClickLeadFormOpens: (d + id) % 7 === 0 ? 3 : 0,
      videoViews: id % 2 ? impressions >> 2 : 0,
      videoCompletions: id % 2 ? impressions >> 4 : 0,
    };
  };

  const analytics = (req) => {
    if (req.query.get('q') !== 'analytics') return error(400, 'MISSING_FIELD', 'Field Value validation failed in REQUEST_PARAMETERS: Data Processing Exception while processing fields [/q]');
    const pivot = req.query.get('pivot');
    if (!['CAMPAIGN', 'CREATIVE'].includes(pivot)) return error(400, 'INVALID_VALUE_FOR_FIELD', `Invalid value for field; wrong type or not in enum values: [/pivot]`);
    if (req.query.get('timeGranularity') !== 'DAILY') return error(400, 'INVALID_VALUE_FOR_FIELD', 'Invalid value for field: [/timeGranularity]');
    const range = restliRange(req.query.get('dateRange'));
    if (!range) return error(400, 'INVALID_VALUE_FOR_FIELD', 'Invalid value for field: [/dateRange]');
    if (range.start > range.end) return error(400, 'START_DATE_AFTER_END_DATE', 'Start date must not be after end date');
    const urns = restliList(req.query.get('accounts'));
    if (!urns || !urns.length) return error(400, 'MISSING_FIELD', 'One of accounts, campaigns or creatives is required');
    const wanted = (req.query.get('fields') || 'impressions,clicks').split(',');
    const elements = [];
    for (const urn of urns) {
      const m = /^urn:li:sponsoredAccount:(\d+)$/.exec(urn);
      const acc = m && accounts.find((x) => x.id === Number(m[1]));
      if (!acc) return error(403, 'USER_NOT_AUTHORIZED', `Not enough permissions to access: ${urn}`);
      const entities = pivot === 'CAMPAIGN'
        ? acc.campaigns.filter((c) => c.status === 'ACTIVE').map((c) => [`urn:li:sponsoredCampaign:${c.id}`, c.id, c.deliversFrom])
        : acc.creatives.filter((c) => c.isServing).map((c) => [c.id, Number(c.id.split(':').pop()), c.deliversFrom]);
      for (let day = range.start; day <= range.end; day += DAY) {
        for (const [urnOf, id, since] of entities) {
          if (day < since || day > today) continue; // eslint-disable-line no-continue
          const parts = { year: new Date(day).getUTCFullYear(), month: new Date(day).getUTCMonth() + 1, day: new Date(day).getUTCDate() };
          const all = { pivotValues: [urnOf], dateRange: { start: parts, end: parts }, ...metrics(acc, id, day) };
          elements.push(Object.fromEntries(Object.entries(all).filter(([k]) => wanted.includes(k))));
        }
      }
    }
    if (elements.length > 15000) return error(400, 'TOO_MANY_ELEMENTS', 'The request would return more than 15000 elements; narrow the date range');
    return { json: { paging: { count: 10, links: [], start: 0 }, elements } };
  };

  const tokenHandler = (req) => {
    const b = req.body || {};
    if (req.method !== 'POST' || req.path !== '/oauth/v2/accessToken') return { status: 404, text: 'Not found' };
    if (b.grant_type !== 'refresh_token') return { status: 400, json: { error: 'invalid_request', error_description: 'A required parameter "grant_type" is missing' } };
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed' } };
    if (b.refresh_token !== REFRESH_TOKEN) return { status: 400, json: { error: 'invalid_request', error_description: 'The provided authorization grant or refresh token is invalid, expired or revoked' } };
    return { json: { access_token: ACCESS_TOKEN, expires_in: 5184000, refresh_token: REFRESH_TOKEN, refresh_token_expires_in: 25920000, scope: 'r_ads,r_ads_reporting' } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) return error(401, 'INVALID_ACCESS_TOKEN', 'Invalid access token', { serviceErrorCode: 65600 });
    if (!/^\d{6}$/.test(req.headers['linkedin-version'] || '')) return error(400, 'VERSION_MISSING', 'A version must be present. Please specify a version by adding the LinkedIn-Version header.', { serviceErrorCode: 1003 });
    if (req.headers['x-restli-protocol-version'] !== '2.0.0') return error(400, 'ILLEGAL_ARGUMENT', 'Rest.li protocol 2.0.0 is required for this resource');
    calls += 1;
    if (calls === 8) return { status: 429, headers: { 'retry-after': '1' }, json: { status: 429, code: 'TOO_MANY_REQUESTS', message: 'Resource level throttle APPLICATION DAY limit for calls to this resource is reached.' } };
    if (req.path === '/rest/adAnalytics') return analytics(req);
    if (req.path === '/rest/adAccounts') {
      if (req.query.get('q') !== 'search') return error(400, 'MISSING_FIELD', 'q is required');
      return page(req, accounts, 1000);
    }
    const m = /^\/rest\/adAccounts\/(\d+)\/(adCampaignGroups|adCampaigns|creatives)$/.exec(req.path);
    const acc = m && accounts.find((a) => a.id === Number(m[1]));
    if (!acc) return error(404, 'NOT_FOUND', 'Not found');
    if (m[2] === 'creatives') {
      if (req.query.get('q') !== 'criteria') return error(400, 'MISSING_FIELD', 'q is required');
      if (req.headers['x-restli-method'] !== 'FINDER') return error(400, 'ILLEGAL_ARGUMENT', 'X-RestLi-Method FINDER is required for a finder on this resource');
      return page(req, acc.creatives, 100);
    }
    if (req.query.get('q') !== 'search') return error(400, 'MISSING_FIELD', 'q is required');
    const statuses = statusesOf(req);
    if (!statuses) return error(400, 'MISSING_FIELD', 'Search criteria is required');
    const list = m[2] === 'adCampaigns' ? acc.campaigns : acc.groups;
    return page(req, list.filter((x) => statuses.includes(x.status)), 1000);
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: REFRESH_TOKEN,
    accessToken: ACCESS_TOKEN,
    handler,
    tokenHandler,
    reset: build,
    today: iso(today),
    day: (n) => iso(today + n * DAY),
    // A new active campaign with two creatives in the second account, which
    // delivers from today; and 3 late conversions on yesterday for the first
    // campaign of the first account.
    advance: () => {
      const acc = accounts[1];
      const c = campaign(acc, acc.groups[0], 140000101 + acc.campaigns.length, 'ACTIVE', acc.campaigns.length, today);
      acc.campaigns.push(c);
      for (let k = 0; k < 2; k += 1) acc.creatives.push(creative(acc, c, 300100001 + acc.creatives.length, 'ACTIVE', acc.creatives.length));
      late.set(`140000001|${today - DAY}`, 3);
    },
    metricsOf: (accountIndex, id, n) => metrics(accounts[accountIndex], id, today + n * DAY),
  };
};

module.exports = { createLinkedInAdsApi };
