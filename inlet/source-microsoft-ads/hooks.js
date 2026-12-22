'use strict';
// Code the Microsoft Advertising config cannot say on its own.
//
// msAuth, the OAuth sign-in: the Microsoft identity platform's token
//   endpoint takes the scope with the refresh token and may answer with a new
//   refresh token, which Microsoft asks apps to keep in place of the old one.
//   The engine's oauth_refresh keeps neither, so this hook keeps the newest
//   refresh token in Studio's keystore (in memory when there is none), under a
//   name made from the client ID and the refresh token the user pasted, and
//   uses it on the next sync. Pasting a new refresh token starts again from
//   that one. A client secret is sent only when one is set (a web app);
//   desktop and mobile apps have none.
// readAccounts       the accounts asked for, or every account of the customer
//                    (AccountsInfo/Query), each read with Account/Query
// readCampaigns      Campaigns/QueryByAccountId, once for each campaign type
//                    (the default is Search only)
// readAdGroups, readAds, readKeywords
//                    AdGroups/QueryByCampaignId, Ads/QueryByAdGroupId (every ad
//                    type) and Keywords/QueryByAdGroupId, walking down from the
//                    account's campaigns
// readCampaignReport, readAdGroupReport, readAdReport, readKeywordReport
//                    The Reporting service is asynchronous: submit a report
//                    request (GenerateReport/Submit), poll it
//                    (GenerateReport/Poll) until it is done, then download a
//                    zip archive with a CSV file. The core reads answers as
//                    text, so the download is fetched here and unzipped with
//                    Node's own zlib.
// msThrottled        whether an answer is Microsoft's rate limit (error 117,
//                    CallRateExceeded) or report limit (207,
//                    ConcurrentRequestOverLimit), which come as HTTP 400
// msError            the message of an ApiFaultDetail / AdApiFaultDetail
// msDate             { Day, Month, Year } as YYYY-MM-DD
// msTime             a DateTime without a zone (UTC) as ISO text
// missingAccounts    the configured account IDs a customer does not have

const crypto = require('node:crypto');
const zlib = require('node:zlib');

const SCOPE = 'https://ads.microsoft.com/msads.manage offline_access';
const CUSTOMER = 'https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13';
const CAMPAIGN = 'https://campaign.api.bingads.microsoft.com/CampaignManagement/v13';
const REPORTING = 'https://reporting.api.bingads.microsoft.com/Reporting/v13';
const CAMPAIGN_TYPES = ['Search', 'Shopping', 'DynamicSearchAds', 'Audience', 'Hotel', 'PerformanceMax', 'App'];
// Performance Max campaigns have asset groups, not ad groups.
const WITH_AD_GROUPS = new Set(['Search', 'Shopping', 'DynamicSearchAds', 'Audience', 'Hotel', 'App']);
const AD_TYPES = ['Text', 'Product', 'AppInstall', 'ExpandedText', 'DynamicSearch', 'ResponsiveAd', 'ResponsiveSearch', 'Hotel'];
const DAY = 86400000;
const WINDOW_DAYS = 31;

// ------------------------------------------------------------------ sign-in

let keystore = null;
const memory = new Map(); // newest refresh tokens when there is no keystore
const sessions = new Map(); // access tokens, by the same name

const nameOf = (config) => `inlet-microsoft-ads-${crypto.createHash('sha256').update(`${String(config.client_id || '').trim()}|${String(config.refresh_token || '').trim()}`).digest('hex').slice(0, 32)}`;

const stored = async (name) => (keystore ? (await keystore.getCredential(name)) || null : memory.get(name) || null);
const store = async (name, token) => {
  if (keystore) await keystore.setCredential(name, token);
  else memory.set(name, token);
};

const refused = (error) => {
  const body = error.body || {};
  const detail = String(body.error_description || body.error || '').split(/\r?\n/)[0].replace(/[.\s]+$/, '');
  const out = new Error(`Microsoft refused the sign-in${detail ? `: ${detail}` : ` (${error.status})`}. Check the client ID (and secret, for a web app) and the tenant, or authorize the app again and paste the new refresh token.`);
  out.failureType = 'config_error';
  return out;
};

const exchange = (http, config, refreshToken) => {
  const tenant = String(config.tenant || 'common').trim() || 'common';
  const secret = String(config.client_secret || '').trim();
  return http.request({
    method: 'POST',
    url: `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
    form: { client_id: String(config.client_id || '').trim(), scope: SCOPE, refresh_token: refreshToken, grant_type: 'refresh_token', ...(secret ? { client_secret: secret } : {}) },
    headers: { accept: 'application/json' },
    retries: 2,
    errorText: (status, body) => (body && (body.error_description || body.error)) || '',
  });
};

// auth hook: { headers } with a Bearer access token.
const msAuth = async (scope, { http }) => {
  const { config } = scope;
  const name = nameOf(config);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: `Bearer ${session.token}` } };
  const pasted = String(config.refresh_token || '').trim();
  const newest = (await stored(name)) || pasted;
  let res;
  try {
    res = await exchange(http, config, newest);
  } catch (error) {
    if (error.status !== 400 && error.status !== 401) throw error;
    // A kept token that no longer works: try the pasted one once.
    if (newest === pasted) throw refused(error);
    try {
      res = await exchange(http, config, pasted);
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

// ------------------------------------------------------------ small helpers

const faults = (body) => (body && typeof body === 'object' ? [...(body.OperationErrors || []), ...(body.Errors || []), ...(body.BatchErrors || [])] : []);

const msThrottled = (body) => faults(body).some((e) => [117, 207, 4204].includes(Number(e && e.Code)) || ['CallRateExceeded', 'ConcurrentRequestOverLimit'].includes(e && e.ErrorCode));

const msError = (body) => {
  const first = faults(body)[0];
  if (first && first.Message) return `${String(first.Message).replace(/[.\s]+$/, '')}${first.ErrorCode ? ` (${first.ErrorCode}${first.Code !== undefined ? ` ${first.Code}` : ''})` : ''}`;
  if (body && body.error_description) return String(body.error_description).split(/\r?\n/)[0];
  if (body && body.Message) return String(body.Message);
  return null;
};

const pad = (n) => String(n).padStart(2, '0');
const msDate = (value) => {
  if (!value || typeof value !== 'object' || !value.Year) return null;
  return `${value.Year}-${pad(value.Month)}-${pad(value.Day)}`;
};

const msTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value);
  if (/Z$|[+-]\d\d:?\d\d$/.test(text)) return text;
  return /^\d{4}-\d{2}-\d{2}T/.test(text) ? `${text}Z` : text;
};

const accountIdsOf = (body) => ((body && body.AccountsInfo) || []).map((a) => String(a.Id));
const missingAccounts = (body, wanted) => {
  const have = new Set(accountIdsOf(body));
  return [].concat(wanted || []).filter((id) => !have.has(String(id)));
};

// One Campaign Management call for an account.
const call = (send, url, json, accountId) => send({ method: 'POST', url, json, headers: accountId ? { CustomerAccountId: String(accountId) } : {} });

// ---------------------------------------------------------------- entities

async function* readAccounts({ config, vars, send }) {
  let ids = [].concat(vars.account_ids || []);
  if (!ids.length) {
    const res = await call(send, `${CUSTOMER}/AccountsInfo/Query`, { CustomerId: String(config.customer_id).trim(), OnlyParentAccounts: false });
    ids = accountIdsOf(res.body);
  }
  for (const id of ids) {
    const res = await call(send, `${CUSTOMER}/Account/Query`, { AccountId: String(id) }, id); // eslint-disable-line no-await-in-loop
    if (res.body && res.body.Account) yield res.body.Account;
  }
}

const campaignsOf = async function* campaignsOf(send, accountId) {
  for (const type of CAMPAIGN_TYPES) {
    const res = await call(send, `${CAMPAIGN}/Campaigns/QueryByAccountId`, { AccountId: String(accountId), CampaignType: type }, accountId); // eslint-disable-line no-await-in-loop
    for (const c of (res.body && res.body.Campaigns) || []) yield { ...c, CampaignType: c.CampaignType || type };
  }
};

const adGroupsOf = async function* adGroupsOf(send, accountId) {
  for await (const c of campaignsOf(send, accountId)) {
    if (!WITH_AD_GROUPS.has(String(c.CampaignType).split(/[ ,]+/)[0])) continue; // eslint-disable-line no-continue
    const res = await call(send, `${CAMPAIGN}/AdGroups/QueryByCampaignId`, { CampaignId: String(c.Id) }, accountId);
    for (const g of (res.body && res.body.AdGroups) || []) yield { group: g, campaign: c };
  }
};

async function* readCampaigns({ slice, send }) {
  const accountId = slice.parent.id;
  for await (const c of campaignsOf(send, accountId)) yield { ...c, AccountId: accountId };
}

async function* readAdGroups({ slice, send }) {
  const accountId = slice.parent.id;
  for await (const { group, campaign } of adGroupsOf(send, accountId)) yield { ...group, CampaignId: campaign.Id, AccountId: accountId };
}

async function* readAds({ slice, send }) {
  const accountId = slice.parent.id;
  for await (const { group, campaign } of adGroupsOf(send, accountId)) {
    const res = await call(send, `${CAMPAIGN}/Ads/QueryByAdGroupId`, { AdGroupId: String(group.Id), AdTypes: AD_TYPES }, accountId);
    for (const ad of (res.body && res.body.Ads) || []) yield { ...ad, AdGroupId: group.Id, CampaignId: campaign.Id, AccountId: accountId };
  }
}

async function* readKeywords({ slice, send }) {
  const accountId = slice.parent.id;
  for await (const { group, campaign } of adGroupsOf(send, accountId)) {
    if (!/^Search/.test(String(campaign.CampaignType))) continue; // eslint-disable-line no-continue
    const res = await call(send, `${CAMPAIGN}/Keywords/QueryByAdGroupId`, { AdGroupId: String(group.Id) }, accountId);
    for (const k of (res.body && res.body.Keywords) || []) yield { ...k, AdGroupId: group.Id, CampaignId: campaign.Id, AccountId: accountId };
  }
}

// ----------------------------------------------------------------- reports

// The metrics asked for in every report. Conversions, AllConversions and
// ViewThroughConversions answer 0 since 2022; the *Qualified columns
// replace them.
const METRICS = ['Impressions', 'Clicks', 'Ctr', 'AverageCpc', 'AverageCpm', 'Spend', 'ConversionsQualified', 'ConversionRate', 'CostPerConversion', 'Revenue', 'ReturnOnAdSpend', 'AllConversionsQualified', 'AllRevenue', 'ViewThroughConversionsQualified'];
const REPORTS = {
  campaign: { type: 'CampaignPerformanceReportRequest', name: 'Campaign performance', columns: ['TimePeriod', 'AccountId', 'CampaignId', 'CampaignName', 'CampaignStatus', 'CampaignType', 'CurrencyCode', ...METRICS] },
  adGroup: { type: 'AdGroupPerformanceReportRequest', name: 'Ad group performance', columns: ['TimePeriod', 'AccountId', 'CampaignId', 'AdGroupId', 'AdGroupName', 'Status', 'CurrencyCode', ...METRICS] },
  ad: { type: 'AdPerformanceReportRequest', name: 'Ad performance', columns: ['TimePeriod', 'AccountId', 'CampaignId', 'AdGroupId', 'AdId', 'AdTitle', 'AdType', 'AdStatus', 'CurrencyCode', ...METRICS] },
  keyword: { type: 'KeywordPerformanceReportRequest', name: 'Keyword performance', columns: ['TimePeriod', 'AccountId', 'CampaignId', 'AdGroupId', 'KeywordId', 'Keyword', 'KeywordStatus', 'CurrencyCode', ...METRICS] },
};
const TEXT = new Set(['AccountId', 'CampaignId', 'CampaignName', 'CampaignStatus', 'CampaignType', 'CurrencyCode', 'AdGroupId', 'AdGroupName', 'Status', 'AdId', 'AdTitle', 'AdType', 'AdStatus', 'KeywordId', 'Keyword', 'KeywordStatus']);

let pollWaits = [2, 3, 5, 10, 15, 30, 30, 30, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60]; // seconds, about 15 minutes in all

// Today in the Reporting service's default time zone (Pacific time):
// a custom date range may not end after it.
const pacificToday = (ms = Date.now()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const dateParts = (day) => {
  const [Year, Month, Day] = day.split('-').map(Number);
  return { Day, Month, Year };
};

// A small zip reader (stored and deflated entries, data descriptors): the
// entries of an archive as [{ name, data }].
const unzip = (buf) => {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('the report download is not a zip archive');
  const count = buf.readUInt16LE(end + 10);
  let offset = buf.readUInt32LE(end + 16);
  const out = [];
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) throw new Error('the report zip has a broken central directory');
    const method = buf.readUInt16LE(offset + 10);
    const compressed = buf.readUInt32LE(offset + 20);
    const nameLength = buf.readUInt16LE(offset + 28);
    const local = buf.readUInt32LE(offset + 42);
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + buf.readUInt16LE(offset + 30) + buf.readUInt16LE(offset + 32);
    if (name.endsWith('/')) continue; // eslint-disable-line no-continue
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + compressed);
    if (method === 0) out.push({ name, data: raw });
    else if (method === 8) out.push({ name, data: zlib.inflateRawSync(raw) });
    else throw new Error(`the report zip uses compression method ${method}, which this source cannot read (${name})`);
  }
  return out;
};

// CSV (RFC 4180: quoted fields, doubled quotes, line breaks inside quotes)
// as a list of rows.
const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const t = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < t.length; i += 1) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
};

// A report value: text columns as they are, the rest as numbers ("12.34%",
// "1,000.00"; "--" when Microsoft computed no value).
const valueOf = (column, raw) => {
  const v = raw === undefined ? '' : String(raw).trim();
  if (v === '' || v === '--') return null;
  if (column === 'TimePeriod') {
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(v);
    return us ? `${us[3]}-${pad(us[1])}-${pad(us[2])}` : v.slice(0, 10);
  }
  if (TEXT.has(column)) return v;
  const n = Number(v.replace(/[%,]/g, ''));
  return Number.isFinite(n) ? n : null;
};

// The records of a report download (a zip archive of one CSV file).
function* recordsOfReport(buf) {
  for (const entry of unzip(buf)) {
    const rows = parseCsv(entry.data.toString('utf8'));
    if (!rows.length) continue; // eslint-disable-line no-continue
    const head = rows[0].map((h) => h.trim());
    for (const r of rows.slice(1)) {
      // A footer line (left out by ExcludeReportFooter, but skipped if it comes).
      if (r.length < head.length && /Microsoft Corporation/.test(r[0] || '')) continue; // eslint-disable-line no-continue
      const rec = {};
      head.forEach((h, i) => {
        rec[h] = valueOf(h, r[i]);
      });
      if (rec.TimePeriod) rec.date = rec.TimePeriod;
      yield rec;
    }
  }
}

const download = async (url, { http, signal, logger }) => {
  const target = http.resolveUrl(url);
  let response;
  for (let attempt = 1; ; attempt += 1) {
    try {
      response = await fetch(target, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(600000)]) : AbortSignal.timeout(600000) }); // eslint-disable-line no-await-in-loop
    } catch (error) {
      if ((signal && signal.aborted) || attempt > 5) throw new http.HttpError(`GET the report download: ${error.cause && error.cause.message ? error.cause.message : error.message}`, { url: 'the report download', failureType: 'transient_error' });
      await http.sleep(http.retryDelay(attempt, null), signal); // eslint-disable-line no-await-in-loop
      continue; // eslint-disable-line no-continue
    }
    if ((response.status === 429 || response.status >= 500) && attempt <= 5) {
      await response.arrayBuffer().catch(() => null); // eslint-disable-line no-await-in-loop
      if (logger && logger.info) logger.info(`The report download answered ${response.status}; waiting to try again`);
      await http.sleep(http.retryDelay(attempt, response), signal); // eslint-disable-line no-await-in-loop
      continue; // eslint-disable-line no-continue
    }
    break;
  }
  if (response.status !== 200) {
    const text = (await response.text().catch(() => '')).slice(0, 300);
    throw new http.HttpError(`The report download answered ${response.status}${text ? `: ${text}` : ''}`, { status: response.status, body: text, url: 'the report download' });
  }
  return Buffer.from(await response.arrayBuffer());
};

const reporter = (kind) =>
  async function* read({ start, slice, send, signal, http, logger }) {
    const report = REPORTS[kind];
    const accountId = String(slice.parent.id);
    const today = pacificToday();
    const first = /^\d{4}-\d{2}-\d{2}/.test(String(start || '')) ? String(start).slice(0, 10) : addDays(today, -90);
    for (let a = first; a <= today; a = addDays(a, WINDOW_DAYS)) {
      if (signal && signal.aborted) return;
      const b = addDays(a, WINDOW_DAYS - 1) < today ? addDays(a, WINDOW_DAYS - 1) : today;
      const submitted = await call(send, `${REPORTING}/GenerateReport/Submit`, { // eslint-disable-line no-await-in-loop
        ReportRequest: {
          ExcludeColumnHeaders: false,
          ExcludeReportFooter: true,
          ExcludeReportHeader: true,
          Format: 'Csv',
          FormatVersion: '2.0',
          ReportName: `Rosetta Inlet ${report.name} ${a} to ${b}`,
          ReturnOnlyCompleteData: false,
          Type: report.type,
          Aggregation: 'Daily',
          Columns: report.columns,
          Scope: { AccountIds: [accountId] },
          Time: { CustomDateRangeStart: dateParts(a), CustomDateRangeEnd: dateParts(b) },
        },
      }, accountId);
      const id = submitted.body && submitted.body.ReportRequestId;
      if (!id) throw new Error(`Microsoft Advertising gave no report request ID for the ${report.name.toLowerCase()} report of account ${accountId}`);
      let status = null;
      for (let n = 0; ; n += 1) {
        const polled = await call(send, `${REPORTING}/GenerateReport/Poll`, { ReportRequestId: id }, accountId); // eslint-disable-line no-await-in-loop
        status = (polled.body && polled.body.ReportRequestStatus) || {};
        if (status.Status === 'Success' || status.Status === 'Error') break;
        if (n >= pollWaits.length) throw Object.assign(new Error(`The ${report.name.toLowerCase()} report of account ${accountId} (${a} to ${b}) was not ready after ${Math.round(pollWaits.reduce((x, y) => x + y, 0) / 60)} minutes; try again later`), { failureType: 'transient_error' });
        if (logger && logger.debug) logger.debug(`Report ${id} is ${status.Status || 'pending'}; waiting`);
        await http.sleep(pollWaits[n] * 1000, signal); // eslint-disable-line no-await-in-loop
      }
      if (status.Status === 'Error') throw new Error(`Microsoft Advertising could not make the ${report.name.toLowerCase()} report of account ${accountId} (${a} to ${b})`);
      // No URL: no data in these days.
      if (status.ReportDownloadUrl) yield* recordsOfReport(await download(status.ReportDownloadUrl, { http, signal, logger })); // eslint-disable-line no-await-in-loop
    }
  };

// Not hooks: main.js passes Studio's keystore; tests forget access tokens and
// shorten the waits.
const useKeystore = (service) => {
  keystore = service && typeof service.getCredential === 'function' && typeof service.setCredential === 'function' ? service : null;
};
const forgetAccessTokens = () => sessions.clear();
const setPollWaits = (seconds) => {
  pollWaits = seconds;
};

module.exports = {
  msAuth,
  msThrottled,
  msError,
  msDate,
  msTime,
  missingAccounts,
  readAccounts,
  readCampaigns,
  readAdGroups,
  readAds,
  readKeywords,
  readCampaignReport: reporter('campaign'),
  readAdGroupReport: reporter('adGroup'),
  readAdReport: reporter('ad'),
  readKeywordReport: reporter('keyword'),
  // Not hooks.
  useKeystore,
  forgetAccessTokens,
  setPollWaits,
  nameOf,
  unzip,
  parseCsv,
  recordsOfReport,
  pacificToday,
  REPORTS,
  AD_TYPES,
  CAMPAIGN_TYPES,
};
