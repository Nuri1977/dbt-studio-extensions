'use strict';
// End to end against recorded PostHog responses (tests/recorded/posthogApi.js,
// sample data written by hand in the shape of PostHog's API docs, not
// captured from a real project): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPostHogApi } = require('./recorded/posthogApi');
const connector = require('../main');

const api = createPostHogApi();
// EU Cloud, the key and project ID pasted with spaces around them, events in
// 2-day windows.
const config = { region: 'eu', api_key: ` ${api.apiKey} `, project_id: ` ${api.projectId} `, start_date: api.startDate, include_events: true, event_names: '', window_days: 2, lookback_minutes: 10 };

runRecordedApiSuite({
  name: 'PostHog',
  type: 'source-posthog',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'phx_wrong' },
  badMessage: /PostHog \(https:\/\/eu\.posthog\.com\) refused the personal API key \(Incorrect authentication credentials\.\)/,
  streams: ['persons', 'cohorts', 'feature_flags', 'insights', 'dashboards', 'annotations', 'experiments', 'surveys', 'actions', 'event_definitions', 'events'],
  // Every record of the REST lists; every event since the start date (one
  // every 15 seconds for 4 days: 11,520 in each 2-day window, read 10,000
  // at a time; the row where a page ends is read twice and kept once).
  first: { persons: 450, cohorts: 12, feature_flags: 140, insights: 230, dashboards: 25, annotations: 60, experiments: 8, surveys: 6, actions: 30, event_definitions: 45, events: 23040 },
  // The lists again in full (a new person and annotation); events: the last
  // 10 minutes before the saved cursor, read again (41), and 5 new ones.
  second: { persons: 451, cohorts: 12, feature_flags: 140, insights: 230, dashboards: 25, annotations: 61, experiments: 8, surveys: 6, actions: 30, event_definitions: 45, events: 46 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.apiKey}` || r.headers.authorization === 'Bearer phx_wrong'), 'the key on every request, trimmed');
    assert.ok(requests.every((r) => r.path.startsWith('/api/projects/4242/')), 'the project ID, trimmed');

    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 23045);
    const [e] = await warehouse("SELECT event, distinct_id, session_id, current_url, lib, properties->>'plan' AS plan, typeof(timestamp) AS ty FROM raw.events WHERE uuid = '01920000-0000-4000-8000-000000000004'");
    assert.deepEqual(e, { event: '$pageview', distinct_id: 'd-4', session_id: 'sess-0', current_url: 'https://example.com/page/4', lib: 'web', plan: 'free', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.events WHERE event = 'signed_up' AND current_url IS NULL"), 5761);
    assert.equal(await n("SELECT count(*) AS n FROM raw.events WHERE elements_chain LIKE 'button%'"), 5761);

    const [p] = await warehouse("SELECT name, is_identified, distinct_ids->>1 AS anon, properties->>'plan' AS plan FROM raw.persons WHERE id = '0191bbbb-0000-4000-8000-000000000010'");
    assert.deepEqual(p, { name: 'person10@example.com', is_identified: true, anon: 'anon-10', plan: 'pro' });
    const [f] = await warehouse('SELECT key, active, rollout_percentage, created_by_email, filters->\'multivariate\'->\'variants\'->0->>\'key\' AS variant FROM raw.feature_flags WHERE id = 510');
    assert.deepEqual(f, { key: 'flag-10', active: true, rollout_percentage: 100, created_by_email: 'user3@example.com', variant: 'control' });
    assert.equal((await warehouse('SELECT active FROM raw.feature_flags WHERE id = 503'))[0].active, false, 'the flag switched off');
    const [i] = await warehouse("SELECT short_id, name, derived_name, query->'source'->>'kind' AS kind, dashboards->>0 AS dash FROM raw.insights WHERE id = 1000");
    assert.deepEqual(i, { short_id: 'ins00000', name: null, derived_name: 'Pageview count 0', kind: 'FunnelsQuery', dash: '300' });
    assert.equal((await warehouse('SELECT feature_flag_id::INTEGER AS f FROM raw.experiments WHERE id = 902'))[0].f, 502);
    assert.equal((await warehouse("SELECT type FROM raw.surveys WHERE id = '0193cccc-0000-4000-8000-000000000001'"))[0].type, 'api');
    assert.equal(await n('SELECT count(*) AS n FROM raw.event_definitions WHERE owner_id IS NOT NULL'), 9);

    const insights = requests.filter((r) => r.path === '/api/projects/4242/insights/');
    assert.deepEqual(insights.map((r) => r.query.get('offset')), [null, '100', '100', '200', null, '100', '200'], 'the 429 on the second page was retried, then the next link followed');
    const queries = requests.filter((r) => r.path === '/api/projects/4242/query/');
    assert.ok(queries.every((r) => r.method === 'POST' && r.body.query.kind === 'HogQLQuery' && r.body.name === 'rosetta_inlet_events'));
    assert.match(queries[0].body.query.query, new RegExp(`timestamp >= toDateTime\\(${Date.parse(`${api.startDate}T00:00:00Z`) / 1000}\\) AND timestamp < toDateTime\\(${Date.parse(`${api.startDate}T00:00:00Z`) / 1000 + 2 * 86400}\\)`));
    assert.ok(queries.every((r) => !/OFFSET/.test(r.body.query.query) && /ORDER BY timestamp ASC, uuid ASC LIMIT 10000$/.test(r.body.query.query)), 'keyset paging, no OFFSET');
    assert.ok(queries.filter((r) => r.body.query.query.includes('toDateTime(') && /timestamp >= toDateTime\(\d+\) AND timestamp < toDateTime\(\d+\)/.test(r.body.query.query)).length >= 6, 'each window, and a second page of the full ones');
  },
});
