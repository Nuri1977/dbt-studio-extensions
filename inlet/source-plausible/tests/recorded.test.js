'use strict';
// End to end against recorded Plausible responses (tests/recorded/plausibleApi.js,
// sample data written by hand in the shape of Plausible's API docs, not
// captured from a real site): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// and changed numbers and an incremental sync. Needs INLET_DUCKDB_NODE_API
// (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPlausibleApi } = require('./recorded/plausibleApi');
const connector = require('../main');

const api = createPlausibleApi();
const T = api.today;
// The key pasted with spaces, the site typed as an address, 100 days of stats.
const config = { api_key: ` ${api.apiKey} `, site_id: 'https://Shop.example.com/', base_url: 'https://plausible.io/', start_date: api.dayText(T - 99), lookback_days: 3, window_days: 31, include_site: true };

const DIMS = {
  daily_stats: [],
  pages: ['event:page'],
  entry_pages: ['visit:entry_page'],
  exit_pages: ['visit:exit_page'],
  sources: ['visit:source'],
  referrers: ['visit:source', 'visit:referrer'],
  utm_campaigns: ['visit:utm_source', 'visit:utm_medium', 'visit:utm_campaign'],
  countries: ['visit:country', 'visit:country_name'],
  devices: ['visit:device'],
  browsers: ['visit:browser'],
  operating_systems: ['visit:os'],
  goal_conversions: ['event:goal'],
};
const counts = (from, to) => Object.fromEntries(Object.entries(DIMS).map(([name, dims]) => [name, api.count(dims, from, to)]));
const first = { site: 1, goals: api.goalCount, custom_properties: 3, ...counts(T - 99, T) };
// Stats: today and the 3 days before it, read again (the cursor is today),
// with one new page today; the Sites API streams again in full.
const second = { site: 1, goals: api.goalCount, custom_properties: 3, ...counts(T - 3, T) };
second.pages += 1;

runRecordedApiSuite({
  name: 'Plausible',
  type: 'source-plausible',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Plausible \(https:\/\/plausible\.io\/\) refused the API key \(Invalid API key or site ID/,
  streams: ['site', 'goals', 'custom_properties', ...Object.keys(DIMS)],
  first,
  second,
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.apiKey}` || r.headers.authorization === 'Bearer wrong'), 'the key on every request, trimmed');
    const queries = requests.filter((r) => r.path === '/api/v2/query');
    assert.ok(queries.every((r) => r.method === 'POST' && r.body.site_id === api.site), 'the site as Plausible names it');

    assert.equal(await n('SELECT count(*) AS n FROM raw.daily_stats'), 100);
    const today = api.dayText(T);
    const [d] = await warehouse(`SELECT visitors::INTEGER AS v, typeof(date) AS ty FROM raw.daily_stats WHERE date = DATE '${today}'`);
    assert.deepEqual(d, { v: api.visitorsOn('', [], T), ty: 'DATE' });
    assert.ok(d.v > 25, "today's numbers were read again after they grew");
    const [old] = await warehouse(`SELECT visitors::INTEGER AS v, visits::INTEGER AS visits, bounce_rate, visit_duration::INTEGER AS dur, views_per_visit FROM raw.daily_stats WHERE date = DATE '${api.dayText(T - 50)}'`);
    assert.equal(old.v, api.visitorsOn('', [], T - 50));
    assert.ok(old.visits >= old.v && old.bounce_rate >= 10 && old.dur >= 20 && old.views_per_visit >= 2);

    assert.equal(await n('SELECT count(*) AS n FROM raw.pages'), api.count(['event:page'], T - 99, T), 'every page, the new one too');
    assert.equal(await n("SELECT count(*) AS n FROM raw.pages WHERE page = '/launch'"), 1);
    const [c] = await warehouse(`SELECT country_name, visitors::INTEGER AS v FROM raw.countries WHERE country = 'MK' AND date = DATE '${api.dayText(T - 10)}'`);
    if (c) assert.deepEqual(c, { country_name: 'North Macedonia', v: api.visitorsOn('visit:country,visit:country_name', ['MK', 'North Macedonia'], T - 10) });
    assert.equal(await n("SELECT count(*) AS n FROM raw.referrers WHERE source = 'Google' AND referrer = 'google.de'") > 0, true);
    assert.equal(await n("SELECT count(DISTINCT utm_campaign) AS n FROM raw.utm_campaigns"), 6);
    const [g] = await warehouse("SELECT goal_type, event_name, page_path, custom_props->>'plan' AS plan, site_id FROM raw.goals WHERE id = '3'");
    assert.deepEqual(g, { goal_type: 'event', event_name: 'Purchase', page_path: null, plan: 'pro', site_id: api.site });
    const [s] = await warehouse("SELECT domain, timezone, tracker_script_configuration->>'outbound_links' AS outbound FROM raw.site");
    assert.deepEqual(s, { domain: api.site, timezone: 'Europe/Skopje', outbound: 'true' });
    assert.ok((await warehouse('SELECT conversion_rate FROM raw.goal_conversions LIMIT 1'))[0].conversion_rate !== null);

    // Pages: 31-day windows of about 11,000 rows, read 10,000 at a time.
    const pages = queries.filter((r) => r.body.dimensions && r.body.dimensions[1] === 'event:page');
    assert.deepEqual(pages.slice(0, 3).map((r) => [r.body.date_range, r.body.pagination]), [
      [[api.dayText(T - 99), api.dayText(T - 69)], { limit: 10000, offset: 0 }],
      [[api.dayText(T - 99), api.dayText(T - 69)], { limit: 10000, offset: 10000 }],
      [[api.dayText(T - 68), api.dayText(T - 38)], { limit: 10000, offset: 0 }],
    ]);
    assert.deepEqual(pages[pages.length - 1].body.date_range, [api.dayText(T - 3), today], 'the incremental sync from 3 days before the cursor to today');
    assert.deepEqual(pages[0].body.order_by, [['time:day', 'asc'], ['event:page', 'asc']], 'a stable order to page through');
    assert.deepEqual(pages[0].body.metrics, ['visitors', 'visits', 'pageviews', 'events'], 'no session metrics with an event dimension');
    const devices = queries.filter((r) => r.body.dimensions && r.body.dimensions.includes('visit:device'));
    assert.equal(JSON.stringify(devices[0].body), JSON.stringify(devices[1].body), 'the query after the 429 was sent again');
    const goals = requests.filter((r) => r.path === '/api/v1/sites/goals');
    assert.deepEqual(goals.slice(0, 2).map((r) => [r.query.get('site_id'), r.query.get('limit'), r.query.get('after')]), [[api.site, '100', null], [api.site, '100', Buffer.from('100').toString('base64url')]]);
  },
});
