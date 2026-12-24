'use strict';
// End to end against recorded Delighted responses (tests/recorded/delightedApi.js,
// written by hand from Delighted's API reference, not captured from a real
// account): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new and changed
// data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createDelightedApi, ORIGIN, T0 } = require('./recorded/delightedApi');
const connector = require('../main');

const api = createDelightedApi();
const config = { api_key: ` ${api.key} `, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Delighted',
  type: 'source-delighted',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Delighted refused the API key \(Invalid API key\)/,
  streams: ['survey_responses', 'people', 'unsubscribes', 'bounces'],
  // Survey responses created on or after the start date (1,200), and those
  // created in 2024 but changed in 2025 (5; the 300 changed responses of
  // 2025 come in both slices and are read once); every person; unsubscribes
  // and bounces from the start date.
  first: { survey_responses: 1205, people: 600, unsubscribes: 205, bounces: 120 },
  // Since the saved cursors (Delighted's since is inclusive, so the last
  // record of each is read again): three new responses and two changed
  // ones (one created in 2024); every person (one new); two new
  // unsubscribes and a new bounce.
  second: { survey_responses: 6, people: 601, unsubscribes: 3, bounces: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.survey_responses'), 1209);
    const [changed] = await warehouse("SELECT comment, tags, created_at < '2025-01-01' AS old, changed_at = updated_at AS by_update FROM raw.survey_responses WHERE id = '100007'");
    assert.deepEqual([changed.comment, JSON.parse(changed.tags), changed.old, changed.by_update], ['Changed my mind', ['changed'], true, true], 'a response created in 2024 and changed now arrives by updated_since');
    const [r] = await warehouse("SELECT person_id, survey_type, score::INTEGER AS score, comment, typeof(created_at) AS ty, updated_at IS NULL AS never, changed_at = created_at AS same, additional_answers->'$[0].question.type' AS q FROM raw.survey_responses WHERE id = '100054'");
    assert.deepEqual(r, { person_id: '500054', survey_type: 'nps', score: 10, comment: null, ty: 'TIMESTAMP WITH TIME ZONE', never: true, same: true, q: '"select_one"' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.survey_responses WHERE updated_at IS NOT NULL"), 307);
    assert.equal(await n("SELECT count(*) AS n FROM raw.survey_responses WHERE json_array_length(notes) > 0"), 153);
    const [p] = await warehouse("SELECT email, phone_number, typeof(last_sent_at) AS ty FROM raw.people WHERE id = '500004'");
    assert.deepEqual(p, { email: 'person4@example.com', phone_number: '+15550100004', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.unsubscribes'), 207);
    assert.equal(await n('SELECT count(*) AS n FROM raw.bounces'), 121);

    const basic = `Basic ${Buffer.from(`${api.key}:`).toString('base64')}`;
    assert.ok(requests.every((r) => r.headers.authorization === basic || r.headers.authorization === `Basic ${Buffer.from('wrong:').toString('base64')}`), 'basic auth, the key as user name, an empty password');
    const responses = requests.filter((r) => r.path === '/v1/survey_responses.json');
    const created = responses.filter((r) => r.query.get('order') === 'asc');
    const updated = responses.filter((r) => r.query.get('order') === 'asc:updated_at');
    assert.equal(created[0].query.get('since'), String(T0 / 1000), 'the start date as Unix seconds');
    assert.ok(created.every((r) => r.query.get('until') && !r.query.has('updated_since') && r.query.get('per_page') === '100'));
    assert.deepEqual(created.slice(0, 13).map((r) => r.query.get('page')), ['1', '2', '3', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'], 'paged by page number (page 3 asked again after the 429)');
    assert.ok(updated.length >= 2 && updated.every((r) => r.query.get('updated_since') && r.query.get('updated_until') && !r.query.has('since')), 'changed responses by updated_since, bounded by updated_until');
    assert.equal(updated[0].query.get('updated_since'), String(T0 / 1000));
    const last = responses[responses.length - 1];
    assert.ok(Number(last.query.get('updated_since')) > T0 / 1000 + 300 * 86400, 'the second sync starts at the saved cursor');
    const people = requests.filter((r) => r.path === '/v1/people.json' && r.query.get('per_page') !== '1');
    assert.ok(people.every((r) => !r.query.has('page')), 'people are not paged by page number');
    assert.equal(people.filter((r) => r.query.get('page_info')).length, 11, 'people were paged by the Link header (5 next pages, then 6)');
    const unsubscribes = requests.filter((r) => r.path === '/v1/unsubscribes.json');
    assert.equal(unsubscribes[0].query.get('since'), String(T0 / 1000));
    assert.ok(unsubscribes.every((r) => r.query.get('until')));
  },
});
