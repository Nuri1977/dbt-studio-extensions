'use strict';
// End to end against recorded Productboard responses
// (tests/recorded/productboardApi.js, written by hand from Productboard's
// REST API v2 reference, not captured from a real workspace): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new and changed entities, notes and
// members and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createProductboardApi, ORIGIN } = require('./recorded/productboardApi');
const connector = require('../main');

const api = createProductboardApi();
// A token pasted with its "Bearer " prefix and spaces.
const config = { api_token: ` Bearer ${api.token} `, start_date: '2025-01-01', lookback_minutes: 10 };

runRecordedApiSuite({
  name: 'Productboard',
  type: 'source-productboard',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Productboard refused the API token \(Unauthorized: The access token is invalid or has been revoked\.\)/,
  streams: ['products', 'components', 'features', 'subfeatures', 'initiatives', 'objectives', 'key_results', 'releases', 'release_groups', 'users', 'companies', 'notes', 'members', 'teams', 'team_members'],
  // Entities and notes updated on or after the start date: of each type
  // with more than ten, the first ten were last changed in 2024; notes made
  // in 2024 (100) are left out. Members, teams and team members whole
  // (disabled and invited members too).
  first: { products: 3, components: 5, features: 250, subfeatures: 130, initiatives: 2, objectives: 8, key_results: 10, releases: 8, release_groups: 3, users: 220, companies: 50, notes: 800, members: 48, teams: 6, team_members: 32 },
  // In each incremental stream: the newest record of the first sync (within
  // the 10 minutes read again) and the new and changed ones (three new and
  // two changed features, a new user, a renamed company, four new and two
  // processed notes). The rest are full refresh (a new member in team 1).
  second: { products: 1, components: 1, features: 6, subfeatures: 1, initiatives: 1, objectives: 1, key_results: 1, releases: 1, release_groups: 1, users: 2, companies: 2, notes: 7, members: 49, teams: 6, team_members: 33 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.features'), 253);
    const f20 = api.uuid('feature', 20);
    const [f] = await warehouse(`SELECT name, status_name, owner_email, parent_type, parent_id, timeframe_granularity, typeof(timeframe_start_date) AS dt, health_status, work_progress, archived, typeof(updated_at) AS ty FROM raw.features WHERE id = '${f20}'`);
    assert.deepEqual(f, { name: 'feature 20', status_name: 'Released', owner_email: 'member20@example.com', parent_type: 'component', parent_id: api.uuid('component', 5), timeframe_granularity: 'month', dt: 'DATE', health_status: 'notSet', work_progress: 39, archived: false, ty: 'TIMESTAMP WITH TIME ZONE' });
    const [linked] = await warehouse(`SELECT parent_id, json_array_length(relationships)::INTEGER AS rels, fields->>'${api.uuid('customField', 'score')}' AS score FROM raw.features WHERE id = '${api.uuid('feature', 30)}'`);
    assert.deepEqual(linked, { parent_id: api.uuid('component', 0), rels: 2, score: '90' }, 'the parent is found though a link comes first');
    assert.equal((await warehouse(`SELECT parent_type FROM raw.subfeatures WHERE id = '${api.uuid('subfeature', 12)}'`))[0].parent_type, 'feature');
    assert.equal((await warehouse(`SELECT parent_id FROM raw.products LIMIT 1`))[0].parent_id, null);
    const [u] = await warehouse(`SELECT email, parent_type FROM raw.users WHERE id = '${api.uuid('user', 15)}'`);
    assert.deepEqual(u, { email: 'customer15@example.com', parent_type: 'company' });
    assert.equal((await warehouse(`SELECT name FROM raw.companies WHERE id = '${api.uuid('company', 30)}'`))[0].name, 'Company 30 (renamed)');
    assert.equal(await n("SELECT count(*) AS n FROM raw.companies WHERE source_system = 'sfdc'"), 25);
    assert.equal(await n('SELECT count(*) AS n FROM raw.notes'), 804);
    const [conv] = await warehouse(`SELECT type, content IS NULL AS no_text, json_array_length(conversation)::INTEGER AS parts, customer_type, customer_id, source_origin FROM raw.notes WHERE id = '${api.uuid('note', 126)}'`);
    assert.deepEqual(conv, { type: 'conversationNote', no_text: true, parts: 2, customer_type: 'company', customer_id: api.uuid('company', 6), source_origin: 'intercom' });
    const [text] = await warehouse(`SELECT content, json_array_length(tags)::INTEGER AS tags, processed FROM raw.notes WHERE id = '${api.uuid('note', 151)}'`);
    assert.deepEqual(text, { content: '<p>It would help if 151 could be exported.</p>', tags: 2, processed: true });
    assert.equal(await n('SELECT count(*) AS n FROM raw.members WHERE disabled'), 3, 'disabled members are asked for');
    assert.equal(await n('SELECT count(*) AS n FROM raw.members WHERE invitation_pending'), 2, 'invited members are asked for');
    assert.equal(await n(`SELECT count(*) AS n FROM raw.team_members WHERE team_id = '${api.uuid('team', 1)}'`), 9);

    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.token}` || r.headers.authorization === 'Bearer wrong'), 'every request is signed with the bearer token');
    assert.ok(requests.every((r) => !r.headers['x-version']), 'API v2 takes no X-Version header');
    const searches = requests.filter((r) => r.path === '/v2/entities/search');
    assert.ok(searches.every((r) => r.method === 'POST' && r.body.data.filter.type.length === 1));
    const featureSearches = searches.filter((r) => r.body.data.filter.type[0] === 'feature');
    assert.deepEqual(featureSearches[0].body, { data: { filter: { type: ['feature'], updatedAt: { from: '2025-01-01T00:00:00.000Z' } } } });
    assert.equal(featureSearches[0].query.get('pageCursor'), null);
    assert.ok(featureSearches.filter((r) => r.query.get('pageCursor')).length >= 2, 'features were paged with the cursor, the body sent again');
    assert.match(featureSearches[featureSearches.length - 1].body.data.filter.updatedAt.from, /^2025-01-22T/, 'the incremental search starts 10 minutes before the saved cursor');
    const notes = requests.filter((r) => r.path === '/v2/notes');
    assert.equal(notes[0].query.get('updatedFrom'), '2025-01-01T00:00:00.000Z');
    assert.ok(notes.filter((r) => r.query.get('pageCursor')).length >= 7, 'notes were paged');
    assert.ok(notes.filter((r) => r.query.get('pageCursor')).every((r) => r.query.get('updatedFrom')), 'the filter goes with each page');
    const members = requests.filter((r) => r.path === '/v2/members');
    assert.ok(members.every((r) => r.query.get('includeDisabled') === 'true' && r.query.get('includeInvitationPending') === 'true'));
    assert.ok(members.some((r) => r.query.get('pageCursor')), 'members were paged');
  },
});
