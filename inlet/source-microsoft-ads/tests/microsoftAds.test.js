'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const zlib = require('node:zlib');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');

const config = { client_id: 'c', refresh_token: 'r', developer_token: 'd', customer_id: '250000001', account_ids: '', tenant: 'common' };

// A zip archive of one deflated file (enough for the reader).
const zipOne = (name, data) => {
  const deflated = zlib.deflateRawSync(data);
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(deflated.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(deflated.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(n.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + n.length, 12);
  end.writeUInt32LE(local.length + n.length + deflated.length, 16);
  return Buffer.concat([local, n, deflated, central, n, end]);
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('rows: Microsoft dates, times and nested fields; report CSV values as numbers', async () => {
  assert.equal(hooks.msDate({ Day: 3, Month: 12, Year: 2026 }), '2026-12-03');
  assert.equal(hooks.msDate(null), null);
  assert.equal(hooks.msTime('2026-11-02T10:15:30.517'), '2026-11-02T10:15:30.517Z');
  assert.equal(hooks.msTime('2026-11-02T10:15:30Z'), '2026-11-02T10:15:30Z');
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams(config);
  const campaigns = streams.find((s) => s.name === 'campaigns');
  const c = campaigns.toRow({ Id: '3200000001', AccountId: '180000001', Name: 'Spring', CampaignType: 'Search', DailyBudget: 50, BiddingScheme: { Type: 'EnhancedCpc' }, EndDate: { Day: 1, Month: 3, Year: 2027 }, StartDate: null }, {});
  assert.deepEqual([c.id, c.account_id, c.daily_budget, c.bidding_scheme_type, c.end_date, c.start_date], ['3200000001', '180000001', 50, 'EnhancedCpc', '2027-03-01', null]);
  const groups = streams.find((s) => s.name === 'ad_groups');
  assert.equal(groups.toRow({ Id: '1', CpcBid: { Amount: 0.75 } }, {}).cpc_bid, 0.75);

  const csv = '\ufeff"TimePeriod","AccountId","CampaignId","AdGroupId","KeywordId","Keyword","KeywordStatus","CurrencyCode","Impressions","Clicks","Ctr","Spend","ConversionsQualified","CostPerConversion","AllRevenue"\r\n'
    + '"2026-12-03","180000001","3200000001","3200000002","3200000003","rosetta ""blue"" shoes","Active","USD","1079","43","3.99%","27.52","2.00","13.76","1200.50"\r\n'
    + '"12/4/2026","180000001","3200000001","3200000002","3200000003","rosetta, shoes","Active","USD","900","0","0.00%","0.00","0.00","--",""\r\n';
  const rows = [...hooks.recordsOfReport(zipOne('report.csv', Buffer.from(csv)))];
  assert.equal(rows.length, 2);
  const keywords = streams.find((s) => s.name === 'keyword_performance_daily');
  const r0 = keywords.toRow(rows[0], {});
  assert.deepEqual([r0.date, r0.keyword_id, r0.keyword, r0.impressions, r0.clicks, r0.ctr, r0.spend, r0.conversions, r0.all_revenue, r0.account_id], ['2026-12-03', '3200000003', 'rosetta "blue" shoes', 1079, 43, 3.99, 27.52, 2, 1200.5, '180000001']);
  const r1 = keywords.toRow(rows[1], {});
  assert.deepEqual([r1.date, r1.keyword, r1.cost_per_conversion, r1.all_revenue], ['2026-12-04', 'rosetta, shoes', null, null]);
});

test('reports: submitted per account in windows of at most 31 days up to today (Pacific), polled, downloaded', async (t) => {
  hooks.setPollWaits([0.01, 0.01, 0.01]);
  t.after(() => hooks.setPollWaits([2, 3, 5, 10, 15, 30, 30, 30, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60]));
  const today = hooks.pacificToday();
  const start = new Date(Date.parse(`${today}T00:00:00Z`) - 40 * 86400000).toISOString().slice(0, 10);
  const sent = [];
  const send = async (req) => {
    sent.push(req);
    if (req.url.endsWith('/GenerateReport/Submit')) return { body: { ReportRequestId: `r${sent.length}` } };
    const polls = sent.filter((x) => x.url.endsWith('/Poll') && x.json.ReportRequestId === req.json.ReportRequestId).length;
    return { body: { ReportRequestStatus: polls === 1 ? { Status: 'Pending', ReportDownloadUrl: null } : { Status: 'Success', ReportDownloadUrl: null } } };
  };
  const http = { sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
  const out = [];
  for await (const r of hooks.readCampaignReport({ start, slice: { parent: { id: '180000001' } }, send, http })) out.push(r);
  assert.equal(out.length, 0, 'no download URL: no data in those days');
  const submits = sent.filter((x) => x.url.endsWith('/Submit'));
  assert.equal(submits.length, 2);
  assert.equal(sent.length, 6, 'each report submitted, then polled until done');
  const [first, second] = submits.map((x) => x.json.ReportRequest);
  assert.deepEqual(first.Time.CustomDateRangeStart, { Day: Number(start.slice(8)), Month: Number(start.slice(5, 7)), Year: Number(start.slice(0, 4)) });
  const end = second.Time.CustomDateRangeEnd;
  assert.equal(`${end.Year}-${String(end.Month).padStart(2, '0')}-${String(end.Day).padStart(2, '0')}`, today);
  assert.deepEqual([first.Type, first.Aggregation, first.Format, first.FormatVersion, first.ExcludeReportHeader, first.ExcludeReportFooter, first.ExcludeColumnHeaders], ['CampaignPerformanceReportRequest', 'Daily', 'Csv', '2.0', true, true, false]);
  assert.deepEqual(first.Scope, { AccountIds: ['180000001'] });
  assert.equal(submits[0].headers.CustomerAccountId, '180000001');
  assert.equal(submits[0].method, 'POST');

  const failing = async (req) => (req.url.endsWith('/Submit') ? { body: { ReportRequestId: 'x' } } : { body: { ReportRequestStatus: { Status: 'Error', ReportDownloadUrl: null } } });
  await assert.rejects(async () => { for await (const r of hooks.readAdReport({ start: today, slice: { parent: { id: '1' } }, send: failing, http })) assert.fail(r); }, /could not make the ad performance report of account 1/);
});

test('errors and rate limits: ApiFaultDetail messages, and 117 and 207 are retried', () => {
  const body = { OperationErrors: [{ Code: 117, ErrorCode: 'CallRateExceeded', Message: 'You have exceeded the number of calls.' }], BatchErrors: [], Type: 'ApiFaultDetail' };
  assert.equal(hooks.msThrottled(body), true);
  assert.equal(hooks.msThrottled({ OperationErrors: [{ Code: 207, ErrorCode: 'ConcurrentRequestOverLimit' }] }), true);
  assert.equal(hooks.msThrottled({ OperationErrors: [{ Code: 105, ErrorCode: 'InvalidCredentials' }] }), false);
  assert.equal(hooks.msError(body), 'You have exceeded the number of calls (CallRateExceeded 117)');
  assert.equal(hooks.msError({ Errors: [{ Code: 1102, ErrorCode: 'InvalidAccountId', Message: 'The account ID is not valid.' }], Type: 'AdApiFaultDetail' }), 'The account ID is not valid (InvalidAccountId 1102)');
  assert.equal(hooks.msError({}), null);
  assert.deepEqual(hooks.missingAccounts({ AccountsInfo: [{ Id: '1' }, { Id: 2 }] }, ['2', '3']), ['3']);
});

test('sign-in: the newest refresh token is kept in the keystore and used next; no secret for a public app', async (t) => {
  const store = new Map();
  hooks.useKeystore({ getCredential: async (k) => store.get(k), setCredential: async (k, v) => store.set(k, v) });
  t.after(() => hooks.useKeystore(null));
  hooks.forgetAccessTokens();
  const forms = [];
  let n = 0;
  const http = {
    request: async (req) => {
      forms.push({ url: req.url, ...req.form });
      n += 1;
      return { body: { access_token: `a${n}`, refresh_token: `r${n}`, expires_in: 3600 } };
    },
  };
  const scope = { config: { client_id: 'c', refresh_token: 'pasted', tenant: 'common' } };
  assert.deepEqual(await hooks.msAuth(scope, { http }), { headers: { authorization: 'Bearer a1' } });
  assert.deepEqual(forms[0], { url: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', client_id: 'c', scope: 'https://ads.microsoft.com/msads.manage offline_access', refresh_token: 'pasted', grant_type: 'refresh_token' });
  assert.equal(store.get(hooks.nameOf(scope.config)), 'r1');
  await hooks.msAuth(scope, { http });
  assert.equal(forms.length, 1, 'the access token is reused while it lasts');
  hooks.forgetAccessTokens();
  await hooks.msAuth({ config: { ...scope.config, client_secret: 's', tenant: 'contoso.onmicrosoft.com' } }, { http });
  assert.equal(forms[1].client_secret, 's');
  assert.equal(forms[1].refresh_token, 'r1', 'the kept refresh token is used, not the pasted one');
  assert.equal(forms[1].url, 'https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/token');
  hooks.forgetAccessTokens();
  await hooks.msAuth(scope, { http });
  assert.equal(forms[2].refresh_token, 'r2', 'and then the one that replaced it');
  hooks.forgetAccessTokens();
  const refusing = { request: async () => { throw Object.assign(new Error('400'), { status: 400, body: { error: 'invalid_grant', error_description: 'AADSTS70000: The grant is not valid.\r\nTrace ID: x' } }); } };
  await assert.rejects(() => hooks.msAuth({ config: { client_id: 'c', refresh_token: 'other' } }, { http: refusing }), (e) => e.failureType === 'config_error' && /Microsoft refused the sign-in: AADSTS70000: The grant is not valid\. Check/.test(e.message) && e.status === undefined);
  assert.equal(definition.requester.auth.name, 'msAuth');
  for (const k of ['client_secret', 'refresh_token', 'developer_token']) assert.equal(definition.spec.properties[k].secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-microsoft-ads', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['accounts', 'campaigns', 'ad_groups', 'ads', 'keywords', 'campaign_performance_daily', 'ad_group_performance_daily', 'ad_performance_daily', 'keyword_performance_daily']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['campaign_performance_daily', 'ad_group_performance_daily', 'ad_performance_daily', 'keyword_performance_daily']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
