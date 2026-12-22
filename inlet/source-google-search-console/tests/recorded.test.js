'use strict';
// End to end against a recorded Google Search Console API
// (tests/recorded/searchConsoleApi.js): check (with a service account key), a
// key Google refuses, discover, a first sync of the two verified properties
// (web and image search, 30 days, pages of 100 rows) into a DuckDB warehouse
// (with one rate limit answer on the way), then one more final day, changed
// clicks and a new sitemap, and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSearchConsoleApi } = require('./recorded/searchConsoleApi');
const hooks = require('../hooks');
const connector = require('../main');

hooks.setRowLimit(100);
const api = createSearchConsoleApi();
const config = { credentials: { auth_type: 'service_account', service_account_key: api.serviceAccountKey }, start_date: api.day(-29), lookback_days: 3, search_types: ['web', 'image'], data_state: 'final' };
const [main, domain, unverified] = api.sites;

runRecordedApiSuite({
  name: 'Google Search Console',
  type: 'source-google-search-console',
  connector,
  api: { origins: { 'https://www.googleapis.com': api.handler, 'https://oauth2.googleapis.com': api.tokenHandler }, advance: api.advance },
  config,
  badConfig: { ...config, credentials: { auth_type: 'service_account', service_account_key: api.otherServiceAccountKey() } },
  badMessage: /Google refused the service account key: Invalid JWT Signature/,
  streams: ['sites', 'sitemaps', 'search_analytics_by_date', 'search_analytics_by_query', 'search_analytics_by_page', 'search_analytics_by_page_query', 'search_analytics_by_country', 'search_analytics_by_device'],
  // Two verified properties (the unverified one is left out); final days are
  // 29 to 3 days ago (27 days). Per day: the main property 130 queries (two
  // pages of 100), 30 pages, 8 countries on web and 10, 5, 2 on image; the
  // domain property 40, 20, 5 on web and no image search; 3 devices each.
  first: { sites: 2, sitemaps: 3, search_analytics_by_date: 81, search_analytics_by_query: 4860, search_analytics_by_page: 1485, search_analytics_by_page_query: 4860, search_analytics_by_country: 405, search_analytics_by_device: 243 },
  // From 3 days before the last day read (3 days ago) to the new last final
  // day (2 days ago): 5 days; and the new sitemap.
  second: { sites: 2, sitemaps: 4, search_analytics_by_date: 15, search_analytics_by_query: 900, search_analytics_by_page: 275, search_analytics_by_page_query: 900, search_analytics_by_country: 75, search_analytics_by_device: 45 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.search_analytics_by_query'), 4860 + 180);
    assert.equal(await n(`SELECT count(DISTINCT date) AS n FROM raw.search_analytics_by_date WHERE site_url = '${main}' AND search_type = 'web'`), 28);
    const [changed] = await warehouse(`SELECT clicks::INTEGER AS clicks, impressions::INTEGER AS impressions, round(ctr, 6)::DOUBLE AS ctr, position::DOUBLE AS position FROM raw.search_analytics_by_date WHERE site_url = '${main}' AND search_type = 'web' AND date = '${api.day(-3)}'`);
    const [expected] = api.rowOf(0, 'web', -3, ['date']);
    assert.deepEqual(changed, { clicks: expected.clicks, impressions: expected.impressions, ctr: Math.round(expected.ctr * 1e6) / 1e6, position: expected.position });
    assert.equal(await n(`SELECT count(*) AS n FROM raw.search_analytics_by_query WHERE site_url = '${domain}' AND search_type = 'image'`), 0);
    assert.equal(await n("SELECT count(*) AS n FROM raw.search_analytics_by_device WHERE device NOT IN ('DESKTOP', 'MOBILE', 'TABLET')"), 0);
    assert.equal(await n("SELECT count(*) AS n FROM raw.search_analytics_by_country WHERE country = 'mkd'"), 3 * 28);
    const [pq] = await warehouse(`SELECT page, query FROM raw.search_analytics_by_page_query WHERE site_url = '${domain}' AND query = 'rosetta inlet 21' LIMIT 1`);
    assert.deepEqual(pq, { page: 'https://shop.rosetta-demo.example/p/1', query: 'rosetta inlet 21' });
    const [sm] = await warehouse(`SELECT warnings::INTEGER AS warnings, errors::INTEGER AS errors, is_sitemaps_index, json_extract_string(contents, '$[0].submitted') AS submitted FROM raw.sitemaps WHERE path = '${main}news-sitemap.xml'`);
    assert.deepEqual(sm, { warnings: 2, errors: 1, is_sitemaps_index: false, submitted: '58' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.sitemaps WHERE is_pending"), 1);
    const queries = requests.filter((r) => r.path.endsWith('/searchAnalytics/query'));
    assert.ok(!queries.some((r) => r.path.includes(encodeURIComponent(unverified))), 'the unverified property is not read');
    assert.ok(queries.every((r) => r.body.dataState === 'final' && r.body.rowLimit === 100 && ['web', 'image'].includes(r.body.type)));
    const byQuery = queries.filter((r) => r.body.dimensions.join() === 'date,query');
    assert.ok(byQuery.every((r) => r.body.startDate === r.body.endDate), 'query rows are asked for one day at a time');
    assert.ok(byQuery.some((r) => r.body.startRow === 100), 'and paged with startRow');
    const byCountry = queries.filter((r) => r.body.dimensions.join() === 'date,country');
    assert.ok(byCountry.some((r) => r.body.startDate === api.day(-29) && r.body.endDate === api.today), 'country rows for the whole range at once');
    assert.ok(queries.some((r) => r.path === `/webmasters/v3/sites/${encodeURIComponent(domain)}/searchAnalytics/query`), 'the property is encoded in the address');
  },
});
