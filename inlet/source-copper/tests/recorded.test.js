'use strict';
// End to end against recorded Copper Developer API responses
// (tests/recorded/copperApi.js, written by hand from Copper's API reference,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCopperApi, ORIGIN, T0 } = require('./recorded/copperApi');
const connector = require('../main');

const api = createCopperApi();
const config = { api_key: ` ${api.apiKey} `, user_email: api.email, start_date: '2025-01-01', lookback_hours: 24 };

runRecordedApiSuite({
  name: 'Copper',
  type: 'source-copper',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong-sample-key' },
  badMessage: /Copper refused the API key and email \(Unauthorized\)\. Check that the key/,
  streams: ['people', 'companies', 'leads', 'opportunities', 'projects', 'tasks', 'activities', 'users', 'pipelines', 'pipeline_stages', 'custom_field_definitions', 'customer_sources', 'loss_reasons'],
  // Records changed (activities dated) since the start date: 30 people, 20
  // companies, 25 leads, 20 opportunities, 4 projects, 10 tasks and 40
  // activities are older. Converted leads are read too. The rest whole.
  first: { people: 420, companies: 160, leads: 235, opportunities: 300, projects: 36, tasks: 220, activities: 460, users: 12, pipelines: 2, pipeline_stages: 7, custom_field_definitions: 6, customer_sources: 4, loss_reasons: 3 },
  // In each incremental stream, the records within 24 hours before the
  // saved cursor, read again, and the new and changed ones: people 10 hours
  // apart (3) plus a new and a changed one; companies 30 hours apart (1)
  // plus 2; leads 13 hours apart (2) plus 2; opportunities 11 hours apart
  // (3) plus 2; projects 5 days apart (1) plus a new one; tasks 17 hours
  // apart (2) plus 2; activities 7 hours apart (4) plus 3 new.
  second: { people: 5, companies: 3, leads: 4, opportunities: 5, projects: 2, tasks: 4, activities: 7, users: 13, pipelines: 2, pipeline_stages: 7, custom_field_definitions: 6, customer_sources: 4, loss_reasons: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.people'), 421);
    assert.equal(await n("SELECT count(*) AS n FROM raw.people WHERE date_modified < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing changed before the start date');
    const [p] = await warehouse("SELECT title, email, company_id::INTEGER AS company, typeof(date_modified) AS ty, json_array_length(custom_fields)::INTEGER AS cf FROM raw.people WHERE id = 10200");
    assert.deepEqual(p, { title: 'VP Sales', email: 'person200@example.com', company: 20050, ty: 'TIMESTAMP WITH TIME ZONE', cf: 2 });
    assert.equal((await warehouse('SELECT name FROM raw.companies WHERE id = 20050'))[0].name, 'Company 50 Ltd');
    assert.equal(await n("SELECT count(*) AS n FROM raw.leads WHERE status = 'Converted'"), 6, 'converted leads are read');
    const [l] = await warehouse('SELECT status, email, converted_opportunity_id::INTEGER AS opp FROM raw.leads WHERE id = 30040');
    assert.deepEqual(l, { status: 'Converted', email: 'lead40@prospect.example.com', opp: 40040 });
    assert.equal((await warehouse('SELECT status FROM raw.leads WHERE id = 30101'))[0].status, 'Qualified');
    const [o] = await warehouse('SELECT status, win_probability::INTEGER AS win, monetary_value::DOUBLE AS value, pipeline_stage_id::INTEGER AS stage FROM raw.opportunities WHERE id = 40150');
    assert.deepEqual(o, { status: 'Won', win: 100, value: 2500, stage: 6003 });
    const [t] = await warehouse('SELECT status, completed_date IS NOT NULL AS done, related_resource_type AS rt FROM raw.tasks WHERE id = 60061');
    assert.deepEqual(t, { status: 'Completed', done: true, rt: 'person' });
    const [a] = await warehouse('SELECT parent_type, activity_category, activity_type_id::INTEGER AS ty FROM raw.activities WHERE id = 70045');
    assert.deepEqual(a, { parent_type: 'opportunity', activity_category: 'user', ty: 1 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.activities'), 463);
    const [s] = await warehouse('SELECT pipeline_name, win_probability::INTEGER AS win FROM raw.pipeline_stages WHERE id = 6004');
    assert.deepEqual(s, { pipeline_name: 'Sales', win: 80 });
    // Requests: the key, the application and the owner's email on every
    // request; POST searches paged with page_number; filters and order.
    assert.ok(requests.every((r) => r.headers['x-pw-application'] === 'developer_api' && r.headers['x-pw-useremail'] === api.email));
    assert.deepEqual([...new Set(requests.map((r) => r.headers['x-pw-accesstoken']))].sort(), ['sample-key-for-tests', 'wrong-sample-key']);
    const people = requests.filter((r) => r.path === '/developer_api/v1/people/search');
    assert.deepEqual(people.map((r) => r.body.page_number), [1, 2, 3, 1], 'three pages, then the incremental read stops at the first page that reaches past its start');
    assert.ok(people.every((r) => r.method === 'POST' && r.body.page_size === 200 && r.body.sort_by === 'date_modified' && r.body.sort_direction === 'desc' && !('minimum_modified_date' in r.body)));
    const opps = requests.filter((r) => r.path === '/developer_api/v1/opportunities/search');
    assert.ok(opps.every((r) => r.body.sort_by === 'date_modified' && r.body.sort_direction === 'asc'));
    assert.equal(opps[0].body.minimum_modified_date, T0);
    const cursor = T0 + 299 * 11 * 3600 + 200;
    assert.equal(opps[opps.length - 1].body.minimum_modified_date, cursor - 24 * 3600, 'the saved cursor less 24 hours');
    assert.ok(requests.filter((r) => r.path === '/developer_api/v1/leads/search').every((r) => r.body.include_converted_leads === true));
    const acts = requests.filter((r) => r.path === '/developer_api/v1/activities/search');
    assert.deepEqual(acts.map((r) => r.body.page_number), [1, 2, 3, 1]);
    assert.equal(acts[0].body.minimum_activity_date, T0);
    assert.ok(requests.filter((r) => r.path === '/developer_api/v1/pipelines').every((r) => r.method === 'GET'));
  },
});
