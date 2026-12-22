'use strict';
// Recorded Microsoft Advertising API (Bing Ads API v13, REST/JSON) for the
// tests, written from Microsoft's API reference: the Microsoft identity
// platform's token endpoint (a refresh token for an access token, answering
// with a new refresh token each time), Customer Management
// (AccountsInfo/Query, Account/Query), Campaign Management
// (Campaigns/QueryByAccountId for one campaign type, AdGroups/QueryByCampaignId,
// Ads/QueryByAdGroupId with AdTypes, Keywords/QueryByAdGroupId) and Reporting
// (GenerateReport/Submit with a typed ReportRequest, GenerateReport/Poll
// answering Pending, then Success with a download URL, or none when there is
// no data), all POST with JSON bodies and the Authorization, DeveloperToken,
// CustomerId and CustomerAccountId headers, IDs (longs) written as text as the
// reference's JSON templates show; errors as an ApiFaultDetail in an HTTP 400
// (OperationErrors with Code, ErrorCode, Message), one rate-limit answer
// (117, CallRateExceeded); and the report downloads: a zip archive of one
// CSV file (FormatVersion 2.0, every value quoted, percentages with %).
// Not captured from a real account.

const zlib = require('node:zlib');

const DAY = 86400000;
const CLIENT_ID = '00000000-0000-4000-8000-00000000c11e';
const REFRESH_TOKEN = 'recorded-msads-refresh-0';
const DEVELOPER_TOKEN = 'recorded-msads-developer-token';
const CUSTOMER_ID = '250000001';
const pad = (n, w = 2) => String(n).padStart(w, '0');
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const pacificToday = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};

// ------------------------------------------------------------------ zip

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const zip = (name, data) => {
  const deflated = zlib.deflateRawSync(data);
  const nameBuf = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(deflated.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(deflated.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  const dirOffset = local.length + nameBuf.length + deflated.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBuf.length, 12);
  end.writeUInt32LE(dirOffset, 16);
  return Buffer.concat([local, nameBuf, deflated, central, nameBuf, end]);
};

// ---------------------------------------------------------------- data

// id, name, number, currency, time zone, campaigns: [type, count, delivering]
const ACCOUNTS = [
  ['180000001', 'Rosetta Shop US', 'F1100001', 'USD', 'PacificTimeUSCanadaTijuana', [['Search', 6, 4], ['Shopping', 2, 1], ['PerformanceMax', 1, 1], ['Audience', 1, 0]]],
  ['180000002', 'Rosetta Shop EU', 'F1100002', 'EUR', 'AmsterdamBerlinBernRomeStockholmVienna', [['Search', 3, 2], ['DynamicSearchAds', 1, 1]]],
  ['180000003', 'Rosetta Archive', 'F1100003', 'USD', 'GreenwichMeanTimeDublinEdinburghLisbonLondon', [['Search', 1, 0]]],
];
const AD_TYPE_OF = { Search: 'ResponsiveSearch', Shopping: 'Product', DynamicSearchAds: 'DynamicSearch', Audience: 'ResponsiveAd', Hotel: 'Hotel', App: 'AppInstall' };
const GROUP_TYPE_OF = { Search: 'SearchStandard', Shopping: null, DynamicSearchAds: 'SearchDynamic', Audience: null, Hotel: 'HotelAds', App: null };
const CAMPAIGN_TYPES = ['Search', 'Shopping', 'DynamicSearchAds', 'Audience', 'Hotel', 'PerformanceMax', 'App', 'ObjectiveBased'];
const AD_TYPES = ['Text', 'Image', 'Product', 'AppInstall', 'ExpandedText', 'DynamicSearch', 'ResponsiveAd', 'ResponsiveSearch', 'Hotel'];
const METRIC_COLUMNS = ['Impressions', 'Clicks', 'Ctr', 'AverageCpc', 'AverageCpm', 'Spend', 'Conversions', 'ConversionsQualified', 'ConversionRate', 'CostPerConversion', 'Revenue', 'ReturnOnAdSpend', 'AllConversions', 'AllConversionsQualified', 'AllRevenue', 'ViewThroughConversions', 'ViewThroughConversionsQualified'];
// The columns this recording knows for each report type (a part of each
// type's documented column set).
const REPORT_TYPES = {
  CampaignPerformanceReportRequest: { level: 'campaign', columns: ['TimePeriod', 'AccountId', 'AccountName', 'AccountNumber', 'CampaignId', 'CampaignName', 'CampaignStatus', 'CampaignType', 'CurrencyCode', ...METRIC_COLUMNS] },
  AdGroupPerformanceReportRequest: { level: 'adGroup', columns: ['TimePeriod', 'AccountId', 'CampaignId', 'CampaignName', 'AdGroupId', 'AdGroupName', 'Status', 'CurrencyCode', ...METRIC_COLUMNS] },
  AdPerformanceReportRequest: { level: 'ad', columns: ['TimePeriod', 'AccountId', 'CampaignId', 'CampaignName', 'AdGroupId', 'AdGroupName', 'AdId', 'AdTitle', 'AdType', 'AdStatus', 'FinalUrl', 'CurrencyCode', ...METRIC_COLUMNS] },
  KeywordPerformanceReportRequest: { level: 'keyword', columns: ['TimePeriod', 'AccountId', 'CampaignId', 'AdGroupId', 'KeywordId', 'Keyword', 'KeywordStatus', 'QualityScore', 'CurrencyCode', ...METRIC_COLUMNS] },
};

const fault = (code, errorCode, message, status = 400) => ({ status, json: { OperationErrors: [{ Code: code, ErrorCode: errorCode, Details: null, Message: message }], BatchErrors: [], TrackingId: '6f1b7a52-0000-4000-8000-000000000000', Type: 'ApiFaultDetail' } });
const isId = (v) => (typeof v === 'string' || typeof v === 'number') && /^\d+$/.test(String(v));

const createMicrosoftAdsApi = () => {
  const today = pacificToday();
  let accounts;
  let refreshTokens; // the ones that still work
  let issued;
  let accessTokens;
  let calls;
  let reports;
  let late;
  let nextId;

  const id = () => String((nextId += 1));
  const ymd = (day) => {
    const [Year, Month, Day] = day.split('-').map(Number);
    return { Day, Month, Year };
  };

  const makeCampaign = (acc, type, k, delivering, since) => {
    const c = {
      Id: id(),
      Name: `${acc.Name} ${type} campaign ${k + 1}`,
      Status: delivering ? 'Active' : 'Paused',
      BudgetType: 'DailyBudgetStandard',
      BudgetId: null,
      DailyBudget: 40 + k * 5,
      TimeZone: acc.TimeZone,
      CampaignType: type,
      SubType: null,
      Languages: ['All'],
      BiddingScheme: type === 'PerformanceMax' ? { Type: 'MaxConversions', MaxCpc: null, TargetCpa: null } : { Type: 'EnhancedCpc' },
      AudienceAdsBidAdjustment: 0,
      StartDate: null,
      EndDate: k === 1 ? ymd(addDays(today, 90)) : null,
      ExperimentId: null,
      FinalUrlSuffix: null,
      ForwardCompatibilityMap: [],
      TrackingUrlTemplate: k % 2 ? '{lpurl}?src=msads' : null,
      UrlCustomParameters: null,
      Settings: type === 'Shopping' ? [{ Type: 'ShoppingSetting', Priority: 0, SalesCountryCode: 'US', StoreId: 1234567 }] : [],
      delivering,
      since,
      groups: [],
    };
    if (type !== 'PerformanceMax') {
      for (let g = 0; g < (since === today ? 1 : 3); g += 1) {
        const group = {
          Id: id(),
          Name: `Ad group ${g + 1}`,
          Status: 'Active',
          AdGroupType: GROUP_TYPE_OF[type],
          Network: type === 'Audience' ? null : 'OwnedAndOperatedAndSyndicatedSearch',
          Language: null,
          CpcBid: { Amount: 0.5 + g / 4 },
          BiddingScheme: { Type: 'InheritFromParent' },
          AdRotation: { Type: 'OptimizeForClicks', StartDate: null, EndDate: null },
          StartDate: ymd(addDays(today, -200)),
          EndDate: null,
          TrackingUrlTemplate: null,
          FinalUrlSuffix: null,
          ads: [],
          keywords: [],
        };
        for (let a = 0; a < 2; a += 1) {
          const adType = AD_TYPE_OF[type];
          const ad = { Id: id(), Type: adType, Status: 'Active', EditorialStatus: a === 1 && g === 2 ? 'Disapproved' : 'Active', DevicePreference: 0, FinalUrls: [`https://shop.example.com/${type.toLowerCase()}/${g + 1}`], FinalMobileUrls: null, FinalUrlSuffix: null, TrackingUrlTemplate: null, UrlCustomParameters: null, ForwardCompatibilityMap: [] };
          if (adType === 'ResponsiveSearch') Object.assign(ad, { Headlines: [1, 2, 3].map((h) => ({ Asset: { Id: id(), Name: null, Type: 'TextAsset', Text: `Headline ${h}` }, AssetPerformanceLabel: 'Learning', EditorialStatus: 'Active', PinnedField: h === 1 ? 'Headline1' : null })), Descriptions: [1, 2].map((d) => ({ Asset: { Id: id(), Name: null, Type: 'TextAsset', Text: `Description ${d}` }, AssetPerformanceLabel: 'Learning', EditorialStatus: 'Active', PinnedField: null })), Path1: 'shop', Path2: 'new', Domain: 'shop.example.com' });
          if (adType === 'DynamicSearch') Object.assign(ad, { Text: 'Find what you need at Rosetta Shop.', TextPart2: null, Path1: 'deals', Path2: null, FinalUrls: null });
          if (adType === 'ResponsiveAd') Object.assign(ad, { BusinessName: acc.Name, CallToAction: 'ShopNow', Headline: 'Rosetta Shop', LongHeadlineString: 'The new collection at Rosetta Shop', Text: 'New arrivals every week.' });
          if (adType === 'Product') Object.assign(ad, { PromotionalText: null, FinalUrls: null });
          group.ads.push(ad);
        }
        if (type === 'Search') {
          for (let w = 0; w < 5; w += 1) group.keywords.push({ Id: id(), Text: `rosetta ${['shoes', 'shirts', 'bags', 'hats', 'socks'][w]} ${g + 1}`, MatchType: ['Exact', 'Phrase', 'Broad'][w % 3], Status: 'Active', EditorialStatus: 'Active', Bid: { Amount: 0.8 + w / 10 }, BiddingScheme: { Type: 'InheritFromParent' }, DestinationUrl: null, FinalUrls: [], FinalMobileUrls: null, TrackingUrlTemplate: null, UrlCustomParameters: null, Param1: null, Param2: null, Param3: null, ForwardCompatibilityMap: [] });
        }
        c.groups.push(group);
      }
    }
    return c;
  };

  const build = () => {
    nextId = 3200000000;
    calls = 0;
    reports = new Map();
    late = new Map();
    refreshTokens = new Set([REFRESH_TOKEN]);
    issued = 0;
    accessTokens = new Set();
    accounts = ACCOUNTS.map(([Id, Name, Number, CurrencyCode, TimeZone, plan], a) => {
      const acc = {
        AccountFinancialStatus: 'ClearFinancialStatus',
        AccountLifeCycleStatus: a === 2 ? 'Inactive' : 'Active',
        AccountMode: 'Expert',
        AutoTagType: 'Inactive',
        BackUpPaymentInstrumentId: null,
        BillingThresholdAmount: null,
        BillToCustomerId: CUSTOMER_ID,
        BusinessAddress: null,
        CurrencyCode,
        ForwardCompatibilityMap: [],
        Id,
        Language: 'English',
        LastModifiedByUserId: '151000001',
        LastModifiedTime: `${addDays(today, -30 - a)}T10:15:30.517`,
        LinkedAgencies: [],
        Name,
        Number,
        ParentCustomerId: CUSTOMER_ID,
        ParentCustomerNumber: 'C2500001',
        PauseReason: a === 2 ? 1 : null,
        PaymentMethodId: null,
        PaymentMethodType: 'Invoice',
        PrimaryUserId: '151000001',
        SalesHouseCustomerId: null,
        SoldToPaymentInstrumentId: null,
        TaxCertificate: null,
        TaxInformation: null,
        TimeStamp: 'AAAAAAB5dJ8=',
        TimeZone,
      };
      acc.campaigns = plan.flatMap(([type, count, delivering]) => Array.from({ length: count }, (_, k) => makeCampaign(acc, type, k, k < delivering, addDays(today, -150))));
      return acc;
    });
  };
  build();

  const strip = ({ delivering, since, groups, ads, keywords, campaigns, ...rest }) => rest; // eslint-disable-line no-unused-vars

  // --------------------------------------------------------------- token

  const token = (req) => {
    if (req.method !== 'POST' || !/^\/common\/oauth2\/v2\.0\/token$/.test(req.path)) return { status: 404, json: { error: 'not_found' } };
    const b = req.body || {};
    if (b.grant_type !== 'refresh_token') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'AADSTS70003: The app requested an unsupported grant type.' } };
    if (b.client_id !== CLIENT_ID) return { status: 400, json: { error: 'unauthorized_client', error_description: 'AADSTS700016: Application was not found in the directory.' } };
    if (b.client_secret !== undefined) return { status: 401, json: { error: 'invalid_client', error_description: 'AADSTS700025: Client is public so neither client_assertion nor client_secret should be presented.' } };
    if (!String(b.scope || '').split(' ').includes('https://ads.microsoft.com/msads.manage')) return { status: 400, json: { error: 'invalid_scope', error_description: 'AADSTS70011: The provided value for the input parameter scope is not valid.' } };
    if (!refreshTokens.has(b.refresh_token)) return { status: 400, json: { error: 'invalid_grant', error_description: 'AADSTS70000: The provided value for the code parameter is not valid.\r\nTrace ID: 00000000-0000-0000-0000-000000000000' } };
    issued += 1;
    const access = `recorded-msads-access-${issued}`;
    const refresh = `recorded-msads-refresh-${issued}`;
    accessTokens.add(access);
    refreshTokens.add(refresh);
    return { json: { token_type: 'Bearer', scope: 'https://ads.microsoft.com/msads.manage', expires_in: 3600, ext_expires_in: 3600, access_token: access, refresh_token: refresh } };
  };

  // ---------------------------------------------------------- API common

  // The common checks; returns a fault, or null.
  const guard = (req, { needsAccount }) => {
    if (req.method !== 'POST') return { status: 405, text: 'Method Not Allowed' };
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ') || !accessTokens.has(auth.slice(7))) return fault(109, 'AuthenticationTokenExpired', 'The OAuth access token has expired or is not valid.');
    if (req.headers.developertoken !== DEVELOPER_TOKEN) return fault(105, 'InvalidCredentials', 'Authentication failed. Either supplied credentials are invalid or the account is inactive.');
    if (req.headers.customerid !== CUSTOMER_ID) return fault(106, 'UserIsNotAuthorized', 'The user does not represent a authorized developer.');
    calls += 1;
    if (calls === 6) return fault(117, 'CallRateExceeded', 'You have exceeded the number of calls that you are allowed to make in a given time period. Please wait for at least 60 seconds before making the call again.');
    if (needsAccount && !accounts.some((x) => x.Id === req.headers.customeraccountid)) return fault(1102, 'InvalidAccountId', 'The account ID is not valid.');
    return null;
  };
  const accountOf = (req, bodyId) => {
    if (bodyId !== undefined && String(bodyId) !== req.headers.customeraccountid) return null;
    return accounts.find((x) => x.Id === req.headers.customeraccountid);
  };

  const clientcenter = (req) => {
    const g = guard(req, { needsAccount: false });
    if (g) return g;
    const b = req.body || {};
    if (req.path === '/CustomerManagement/v13/AccountsInfo/Query') {
      if (b.CustomerId !== undefined && b.CustomerId !== null && String(b.CustomerId) !== CUSTOMER_ID) return fault(1030, 'CustomerIdInvalid', 'The customer identifier is not valid.');
      return { json: { AccountsInfo: accounts.map((x) => ({ AccountLifeCycleStatus: x.AccountLifeCycleStatus, Id: x.Id, Name: x.Name, Number: x.Number, PauseReason: x.PauseReason })) } };
    }
    if (req.path === '/CustomerManagement/v13/Account/Query') {
      if (!isId(b.AccountId)) return fault(1102, 'InvalidAccountId', 'The account ID is not valid.');
      const acc = accounts.find((x) => x.Id === String(b.AccountId));
      if (!acc) return fault(1102, 'InvalidAccountId', 'The account ID is not valid.');
      return { json: { Account: strip(acc) } };
    }
    return { status: 404, text: 'Not Found' };
  };

  const findGroup = (acc, groupId) => {
    for (const c of acc.campaigns) for (const g of c.groups) if (g.Id === String(groupId)) return { c, g };
    return null;
  };

  const campaign = (req) => {
    const g = guard(req, { needsAccount: true });
    if (g) return g;
    const b = req.body || {};
    const path = req.path.replace('/CampaignManagement/v13', '');
    if (path === '/Campaigns/QueryByAccountId') {
      const acc = accountOf(req, b.AccountId);
      if (!acc) return fault(1102, 'InvalidAccountId', 'The AccountId in the body must be the CustomerAccountId of the header.');
      const type = b.CampaignType === undefined || b.CampaignType === null ? 'Search' : b.CampaignType;
      if (!CAMPAIGN_TYPES.includes(type)) return fault(1100, 'InvalidCampaignType', `The campaign type ${type} is not valid in this recording (one type a call).`);
      return { json: { Campaigns: acc.campaigns.filter((c) => c.CampaignType === type).map(strip) } };
    }
    const acc = accountOf(req);
    if (path === '/AdGroups/QueryByCampaignId') {
      const c = acc.campaigns.find((x) => x.Id === String(b.CampaignId));
      if (!c) return fault(1100, 'CampaignServiceInvalidCampaignId', 'The campaign ID is not valid.');
      return { json: { AdGroups: c.groups.map(strip) } };
    }
    if (path === '/Ads/QueryByAdGroupId') {
      const found = findGroup(acc, b.AdGroupId);
      if (!found) return fault(1201, 'CampaignServiceInvalidAdGroupId', 'The ad group ID is not valid.');
      if (!Array.isArray(b.AdTypes) || !b.AdTypes.length || b.AdTypes.some((t) => !AD_TYPES.includes(t))) return fault(1312, 'CampaignServiceAdTypeInvalid', 'AdTypes must list valid ad types.');
      return { json: { Ads: found.g.ads.filter((x) => b.AdTypes.includes(x.Type)) } };
    }
    if (path === '/Keywords/QueryByAdGroupId') {
      const found = findGroup(acc, b.AdGroupId);
      if (!found) return fault(1201, 'CampaignServiceInvalidAdGroupId', 'The ad group ID is not valid.');
      return { json: { Keywords: found.g.keywords } };
    }
    return { status: 404, text: 'Not Found' };
  };

  // --------------------------------------------------------------- reports

  const metrics = (entityId, day, extra) => {
    const n = Math.round(Date.parse(`${day}T00:00:00Z`) / DAY);
    const seed = Number(String(entityId).slice(-3));
    const impressions = 300 + ((seed * 29) % 500) + (n % 7) * 17;
    const clicks = Math.max(1, Math.floor(impressions / 25) + (n % 3));
    const spend = clicks * (0.6 + (seed % 5) / 10);
    const conversions = extra + ((n + seed) % 4 === 0 ? 2 : (n + seed) % 3 === 0 ? 1 : 0);
    const revenue = conversions * 42.5;
    return {
      Impressions: String(impressions),
      Clicks: String(clicks),
      Ctr: `${((clicks / impressions) * 100).toFixed(2)}%`,
      AverageCpc: (spend / clicks).toFixed(2),
      AverageCpm: ((spend / impressions) * 1000).toFixed(2),
      Spend: spend.toFixed(2),
      Conversions: '0',
      ConversionsQualified: conversions.toFixed(2),
      ConversionRate: `${((conversions / clicks) * 100).toFixed(2)}%`,
      CostPerConversion: conversions ? (spend / conversions).toFixed(2) : '',
      Revenue: revenue.toFixed(2),
      ReturnOnAdSpend: `${((revenue / spend) * 100).toFixed(2)}%`,
      AllConversions: '0',
      AllConversionsQualified: (conversions + (n % 2)).toFixed(2),
      AllRevenue: (revenue + (n % 2) * 10).toFixed(2),
      ViewThroughConversions: '0',
      ViewThroughConversionsQualified: String(n % 3 === 0 ? 1 : 0),
      QualityScore: seed % 4 === 0 ? '--' : String(5 + (seed % 5)),
    };
  };

  // The rows of a report: one per delivering entity and day.
  const rowsOf = (acc, level, from, to) => {
    const out = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      for (const c of acc.campaigns) {
        if (!c.delivering || d < c.since || d > today) continue; // eslint-disable-line no-continue
        const base = { TimePeriod: d, AccountId: acc.Id, AccountName: acc.Name, AccountNumber: acc.Number, CampaignId: c.Id, CampaignName: c.Name, CampaignStatus: c.Status, CampaignType: c.CampaignType, CurrencyCode: acc.CurrencyCode };
        if (level === 'campaign') {
          out.push({ ...base, ...metrics(c.Id, d, 0) });
          continue; // eslint-disable-line no-continue
        }
        for (const g of c.groups) {
          const gb = { ...base, AdGroupId: g.Id, AdGroupName: g.Name, Status: g.Status };
          if (level === 'adGroup') out.push({ ...gb, ...metrics(g.Id, d, 0) });
          if (level === 'ad') for (const ad of g.ads) out.push({ ...gb, AdId: ad.Id, AdTitle: ad.Type === 'ResponsiveSearch' ? '' : ad.Headline || '', AdType: { ResponsiveSearch: 'Responsive search ad', Product: 'Product ad', DynamicSearch: 'Dynamic search ad', ResponsiveAd: 'Responsive ad' }[ad.Type], AdStatus: ad.Status, FinalUrl: (ad.FinalUrls || [''])[0], ...metrics(ad.Id, d, 0) });
          if (level === 'keyword') for (const k of g.keywords) out.push({ ...gb, KeywordId: k.Id, Keyword: k.Text, KeywordStatus: k.Status, ...metrics(k.Id, d, late.get(`${k.Id}|${d}`) || 0) });
        }
      }
    }
    return out;
  };

  const reporting = (req) => {
    const g = guard(req, { needsAccount: true });
    if (g) return g;
    const b = req.body || {};
    const path = req.path.replace('/Reporting/v13', '');
    if (path === '/GenerateReport/Submit') {
      const r = b.ReportRequest;
      if (!r) return fault(100, 'NullRequest', 'The request message is null.');
      const type = REPORT_TYPES[r.Type];
      if (!type) return fault(2001, 'InvalidReportRequestType', `The report request type ${r.Type} is not valid (use a derived type).`);
      if (r.Format !== 'Csv' || r.Aggregation !== 'Daily') return fault(2006, 'ReportingServiceInvalidReportAggregation', 'This recording answers daily CSV reports only.');
      const cols = r.Columns || [];
      const unknown = cols.filter((x) => !type.columns.includes(x));
      if (!cols.includes('TimePeriod') || unknown.length) return fault(2010, 'ReportingServiceInvalidReportColumns', `Columns not valid for ${r.Type}: ${unknown.join(', ') || 'TimePeriod is missing'}.`);
      const ids = ((r.Scope || {}).AccountIds || []).map(String);
      if (ids.length !== 1 || ids[0] !== req.headers.customeraccountid) return fault(2016, 'ReportingServiceInvalidAccountIds', 'Scope.AccountIds must be the account of the CustomerAccountId header in this recording.');
      const t = r.Time || {};
      const s = t.CustomDateRangeStart;
      const e = t.CustomDateRangeEnd;
      if (!s || !e) return fault(2013, 'ReportingServiceInvalidCustomDateRange', 'A custom date range needs a start and an end.');
      const from = `${s.Year}-${pad(s.Month)}-${pad(s.Day)}`;
      const to = `${e.Year}-${pad(e.Month)}-${pad(e.Day)}`;
      if (from > to) return fault(2013, 'ReportingServiceInvalidCustomDateRangeStart', 'The start date must be earlier than or the same as the end date.');
      if (to > today) return fault(2014, 'ReportingServiceInvalidCustomDateRangeEnd', 'The end date cannot be later than today.');
      const reportId = `${Date.now()}${pad(reports.size, 6)}`;
      reports.set(reportId, { polls: 0, account: req.headers.customeraccountid, level: type.level, cols, from, to, includeHeader: r.ExcludeColumnHeaders === false || r.ExcludeColumnHeaders === undefined });
      return { json: { ReportRequestId: reportId } };
    }
    if (path === '/GenerateReport/Poll') {
      const rep = reports.get(String(b.ReportRequestId));
      if (!rep || rep.account !== req.headers.customeraccountid) return fault(2100, 'ReportingServiceInvalidReportId', 'The report request ID is not valid.');
      rep.polls += 1;
      if (rep.polls === 1) return { json: { ReportRequestStatus: { ReportDownloadUrl: null, Status: 'Pending' } } };
      const acc = accounts.find((x) => x.Id === rep.account);
      if (!rep.file) {
        const rows = rowsOf(acc, rep.level, rep.from, rep.to);
        if (!rows.length) return { json: { ReportRequestStatus: { ReportDownloadUrl: null, Status: 'Success' } } };
        const quote = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = [...(rep.includeHeader ? [rep.cols.map(quote).join(',')] : []), ...rows.map((row) => rep.cols.map((c) => quote(row[c])).join(','))];
        rep.file = zip(`${String(b.ReportRequestId)}.csv`, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`${lines.join('\r\n')}\r\n`)]));
        rep.rows = rows.length;
      }
      return { json: { ReportRequestStatus: { ReportDownloadUrl: `https://download.api.bingads.microsoft.com/ReportDownload/${b.ReportRequestId}.zip?sv=2021-08-06&se=recorded&sig=recorded-signature`, Status: 'Success' } } };
    }
    return { status: 404, text: 'Not Found' };
  };

  const downloads = (req) => {
    const m = /^\/ReportDownload\/(\d+)\.zip$/.exec(req.path);
    const rep = m && reports.get(m[1]);
    if (!rep || !rep.file || req.query.get('sig') !== 'recorded-signature') return { status: 403, text: 'AuthenticationFailed' };
    return { headers: { 'content-type': 'application/x-zip-compressed' }, text: rep.file };
  };

  return {
    clientId: CLIENT_ID,
    refreshToken: REFRESH_TOKEN,
    developerToken: DEVELOPER_TOKEN,
    customerId: CUSTOMER_ID,
    today,
    addDays,
    token,
    clientcenter,
    campaign,
    reporting,
    downloads,
    reset: build,
    accountIds: () => accounts.slice(0, 2).map((x) => x.Id),
    account: (i) => accounts[i],
    validRefreshTokens: () => [...refreshTokens],
    reportsMade: () => [...reports.values()],
    callsMade: () => calls,
    // Between the syncs: the refresh token the user pasted stops working
    // (Microsoft replaced it), so only the newest kept one signs in; in the
    // second account a new Search campaign with an ad group, two ads and five
    // keywords, delivering since today; and 3 late conversions on yesterday
    // for the first keyword of the first account.
    advance: () => {
      refreshTokens.delete(REFRESH_TOKEN);
      accessTokens.clear();
      const acc = accounts[1];
      acc.campaigns.push(makeCampaign(acc, 'Search', 3, true, today));
      const k = accounts[0].campaigns[0].groups[0].keywords[0];
      late.set(`${k.Id}|${addDays(today, -1)}`, 3);
    },
    metricsOf: (entityId, day, extra = 0) => metrics(entityId, day, extra),
  };
};

module.exports = { createMicrosoftAdsApi };
