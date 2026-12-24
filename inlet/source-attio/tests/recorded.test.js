'use strict';
// End to end against recorded Attio REST API responses
// (tests/recorded/attioApi.js, written by hand from Attio's API reference,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and a second sync. Attio has no filter on when
// a record changed, so every stream is read whole each time. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAttioApi, ORIGIN } = require('./recorded/attioApi');
const connector = require('../main');

const api = createAttioApi();
const config = { access_token: ` ${api.token} `, include_deals: true, other_objects: ' Partners ' };

runRecordedApiSuite({
  name: 'Attio',
  type: 'source-attio',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong-sample-token' },
  badMessage: /Attio does not know this access token, or it was revoked\./,
  streams: ['workspace_members', 'objects', 'lists', 'people', 'companies', 'deals', 'list_entries', 'notes', 'tasks', 'custom_object_records'],
  // Everything, read whole: list entries of three lists (520, 40 and 7).
  first: { workspace_members: 6, objects: 6, lists: 3, people: 1100, companies: 640, deals: 120, list_entries: 567, notes: 130, tasks: 75, custom_object_records: 30 },
  // Read whole again, with a new member, person, deal, list entry, two
  // notes and a task.
  second: { workspace_members: 7, objects: 6, lists: 3, people: 1101, companies: 640, deals: 121, list_entries: 568, notes: 132, tasks: 76, custom_object_records: 30 },
  after: async ({ n, warehouse, requests }) => {
    const [p] = await warehouse("SELECT name, email, json_array_length(email_addresses)::INTEGER AS emails, job_title, company_record_id, typeof(created_at) AS ty, values->'name'->0->>'last_name' AS last FROM raw.people WHERE record_id = 'cccc0000-0000-4000-8000-000000000008'");
    assert.deepEqual(p, { name: 'Person 8', email: 'person8@example.com', emails: 2, job_title: 'Founder', company_record_id: 'dddd0000-0000-4000-8000-000000000008', ty: 'TIMESTAMP WITH TIME ZONE', last: '8' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.people WHERE created_at = TIMESTAMPTZ '2025-01-01 08:00:00+00' AND phone_numbers::VARCHAR = '[\"+38970000008\"]'"), 1);
    const [c] = await warehouse("SELECT name, domains->>0 AS domain, categories::VARCHAR AS cats, employee_range FROM raw.companies WHERE record_id = 'dddd0000-0000-4000-8000-000000000010'");
    assert.deepEqual(c, { name: 'Company 10 Renamed', domain: 'company10.example.com', cats: '["B2B","SaaS"]', employee_range: '11-50' });
    const [d] = await warehouse("SELECT stage, value::DOUBLE AS value, currency, json_array_length(people_record_ids)::INTEGER AS people FROM raw.deals WHERE record_id = 'eeee0000-0000-4000-8000-000000000120'");
    assert.deepEqual(d, { stage: 'Won 🎉', value: 4000, currency: 'EUR', people: 2 });
    assert.deepEqual(await warehouse('SELECT list_slug, count(*)::INTEGER AS n FROM raw.list_entries GROUP BY list_slug ORDER BY list_slug'), [{ list_slug: 'hiring', n: 40 }, { list_slug: 'investors', n: 7 }, { list_slug: 'sales_pipeline', n: 521 }]);
    assert.equal((await warehouse("SELECT parent_object FROM raw.list_entries WHERE list_slug = 'hiring' LIMIT 1"))[0].parent_object, 'people');
    const [t] = await warehouse("SELECT is_completed, completed_at IS NOT NULL AS done FROM raw.tasks WHERE task_id = '66660000-0000-4000-8000-000000000005'");
    assert.deepEqual(t, { is_completed: true, done: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.notes WHERE created_by_actor_type = 'api-token'"), 19);
    assert.equal(await n("SELECT count(*) AS n FROM raw.custom_object_records WHERE object = 'partners'"), 30);
    assert.equal(await n("SELECT count(*) AS n FROM raw.workspace_members WHERE access_level = 'suspended'"), 1);
    // Requests: the Bearer token; records and entries paged with offset in
    // the JSON body; notes 50 and tasks 500 to a page in the query.
    assert.deepEqual([...new Set(requests.map((r) => r.headers.authorization))].sort(), [`Bearer ${api.token}`, 'Bearer wrong-sample-token']);
    const people = requests.filter((r) => r.path === '/v2/objects/people/records/query');
    assert.deepEqual(people.map((r) => r.body.offset), [0, 500, 1000, 0, 500, 1000]);
    assert.ok(people.every((r) => r.method === 'POST' && r.body.limit === 500));
    const pipeline = requests.filter((r) => r.path === '/v2/lists/11110000-0000-4000-8000-000000000000/entries/query');
    assert.deepEqual(pipeline.map((r) => r.body.offset), [0, 500, 0, 500]);
    const notes = requests.filter((r) => r.path === '/v2/notes');
    assert.deepEqual(notes.map((r) => r.query.get('offset')), ['0', '50', '100', '0', '50', '100']);
    assert.ok(notes.every((r) => r.query.get('limit') === '50'));
    assert.ok(requests.filter((r) => r.path === '/v2/tasks').every((r) => r.query.get('sort') === 'created_at:asc' && r.query.get('limit') === '500'));
    assert.ok(requests.some((r) => r.path === '/v2/objects/partners/records/query'), 'the custom object is read by its slug');
  },
});
