'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { snake, toDay, toMetric, propertyId, REPORTS, METRIC_TYPES, spec } = require('../lib/ga4Source');
const { createGa4Api } = require('./recorded/ga4Api');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { createGa4Source } = require('../lib/ga4Source');

test('names, dates and values', () => {
  assert.equal(snake('sessionSource'), 'session_source');
  assert.equal(snake('customEvent:plan'), 'custom_event_plan');
  assert.equal(toDay('20261221'), '2026-12-21');
  assert.equal(toMetric('12.5'), 12.5);
  assert.equal(toMetric(''), null);
  assert.equal(propertyId('properties/123'), '123');
  assert.equal(propertyId('G-ABC123'), null, 'a measurement ID is not a property ID');
});

test('built-in reports: at most 9 dimensions and 10 metrics, every metric typed', () => {
  for (const r of REPORTS) {
    assert.ok(r.dimensions.length <= 9 && r.metrics.length <= 10, r.name);
    for (const m of r.metrics) assert.ok(METRIC_TYPES[m], `${r.name}: ${m}`);
  }
  assert.equal(spec().connectionSpecification.properties.credentials.oneOf[0].properties.service_account_key.secret, true);
});

test('a report bigger than a page is read page by page, by OAuth refresh token', async () => {
  const api = createGa4Api();
  const servers = [];
  const map = {};
  for (const [origin, handler] of Object.entries(api.origins)) {
    const s = await startApi(handler); // eslint-disable-line no-await-in-loop
    servers.push(s);
    map[origin] = s;
  }
  redirect(map);
  try {
    const inlet = core.activate(fakeApi());
    const source = createGa4Source(inlet);
    const config = { credentials: { auth_type: 'oauth', client_id: api.client.id, client_secret: api.client.secret, refresh_token: api.client.refresh }, property_ids: ['123456789'], start_date: '2026-11-01', end_date: '2026-11-03', lookback_days: 3, window_days: 30 };
    const [, traffic] = await source.streams(config);
    traffic.pageSize = 10;
    const rows = [];
    for await (const slice of traffic.streamSlices({ syncMode: 'full_refresh' })) {
      for await (const r of traffic.readRecords({ streamSlice: slice })) rows.push(r);
    }
    assert.equal(rows.length, 3 * 16);
    assert.equal(new Set(rows.map((r) => `${r.date}|${r.session_source}|${r.session_medium}|${r.session_campaign_name}`)).size, 48);
    const pages = servers[1].requests.filter((r) => r.path.endsWith(':runReport')).length;
    assert.equal(pages, 5);
  } finally {
    delete process.env.INLET_HTTP_REDIRECT;
    for (const s of servers) await s.close(); // eslint-disable-line no-await-in-loop
  }
});
