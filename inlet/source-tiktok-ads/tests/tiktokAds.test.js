'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');

const config = { access_token: 't', advertiser_ids: '7300000000000000001' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('rows: TikTok times are UTC; report rows take the day and metrics as numbers', async () => {
  assert.equal(hooks.tiktokTime('2025-12-03 10:20:30'), '2025-12-03T10:20:30Z');
  assert.equal(hooks.tiktokTime(1735689600), '2025-01-01T00:00:00.000Z');
  assert.equal(hooks.tiktokTime(null), null);
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams(config);
  const campaigns = streams.find((s) => s.name === 'campaigns');
  const c = campaigns.toRow({ campaign_id: '1800000000000000001', campaign_name: 'Spring', budget: 500, modify_time: '2025-12-03 10:20:30' }, {});
  assert.deepEqual([c.campaign_id, c.budget, c.modify_time], ['1800000000000000001', 500, '2025-12-03T10:20:30.000Z']);
  const sent = [];
  const send = async (req) => {
    sent.push(req);
    return { body: { code: 0, message: 'OK', data: { list: [{ dimensions: { ad_id: '1600000000000000001', stat_time_day: '2025-12-03 00:00:00' }, metrics: { ad_name: 'Ad 1', campaign_id: '1800000000000000001', spend: '14.68', impressions: '1079', conversion: '2', ctr: '-' } }], page_info: { page: 1, page_size: 1000, total_page: 1, total_number: 1 } } } };
  };
  const start = new Date(Date.now() - 44 * 86400000).toISOString().slice(0, 10);
  const rows = [];
  for await (const r of hooks.readAdReport({ start, slice: { value: '7300000000000000001' }, send })) rows.push(r);
  assert.equal(sent.length, 2, 'two windows of at most 30 days');
  assert.deepEqual([sent[0].query.start_date, sent[1].query.end_date], [start, new Date().toISOString().slice(0, 10)]);
  for (const s of sent) assert.ok((Date.parse(s.query.end_date) - Date.parse(s.query.start_date)) / 86400000 + 1 <= 30);
  assert.deepEqual(JSON.parse(sent[0].query.dimensions), ['ad_id', 'stat_time_day']);
  assert.deepEqual(JSON.parse(sent[0].query.filtering), [{ field_name: 'ad_status', filter_type: 'IN', filter_value: '["STATUS_ALL"]' }]);
  assert.equal(sent[0].query.data_level, 'AUCTION_AD');
  const reports = streams.find((s) => s.name === 'ad_report_daily');
  const row = reports.toRow(rows[0], {});
  assert.deepEqual([row.ad_id, row.stat_date, row.advertiser_id, row.campaign_id, row.spend, row.impressions, row.conversions, row.ctr], ['1600000000000000001', '2025-12-03', '7300000000000000001', '1800000000000000001', 14.68, 1079, 2, null]);
});

test('errors in an HTTP 200: a throttled request is waited out and sent again, a refused token is a settings problem', async (t) => {
  hooks.setRetryWaits([0.01, 0.01]);
  t.after(() => hooks.setRetryWaits([10, 60, 300]));
  let n = 0;
  const throttledOnce = async () => {
    n += 1;
    return { body: n === 1 ? { code: 40100, message: 'Too many requests.' } : { code: 0, data: { list: [{ campaign_id: '1' }], page_info: { page: 1, total_page: 1 } } } };
  };
  const out = [];
  for await (const r of hooks.readCampaigns({ slice: { value: 'a1' }, send: throttledOnce })) out.push(r);
  assert.deepEqual(out, [{ advertiser_id: 'a1', campaign_id: '1' }]);
  assert.equal(n, 2);
  const refused = async () => ({ body: { code: 40105, message: 'Access token is incorrect or has been revoked.' } });
  await assert.rejects(async () => { for await (const r of hooks.readAds({ slice: { value: 'a1' }, send: refused })) assert.fail(r); }, (e) => e.failureType === 'config_error' && /Access token is incorrect.*40105/.test(e.message));
  const alwaysThrottled = async () => ({ body: { code: 40100, message: 'Too many requests.' } });
  await assert.rejects(async () => { for await (const r of hooks.readAdGroups({ slice: { value: 'a1' }, send: alwaysThrottled })) assert.fail(r); }, (e) => e.failureType === 'transient_error');
});

test('sign-in: the long-term token goes in the Access-Token header; advertiser IDs are required', () => {
  assert.deepEqual([definition.requester.auth.type, definition.requester.auth.name], ['header', 'Access-Token']);
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.deepEqual(definition.spec.required, ['access_token', 'advertiser_ids']);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-tiktok-ads', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['advertisers', 'campaigns', 'ad_groups', 'ads', 'campaign_report_daily', 'ad_report_daily']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['campaign_report_daily', 'ad_report_daily']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
