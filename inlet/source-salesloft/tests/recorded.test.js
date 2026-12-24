'use strict';
// End to end against recorded Salesloft REST API v2 responses
// (tests/recorded/salesloftApi.js, written by hand from Salesloft's API
// reference, not captured from a real account): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer on
// the way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSalesloftApi, ORIGIN } = require('./recorded/salesloftApi');
const connector = require('../main');

const api = createSalesloftApi();
const config = { api_key: ` ${api.apiKey} `, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Salesloft',
  type: 'source-salesloft',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong-key-for-tests' },
  badMessage: /Salesloft refused the API key \(Not Authorized\)\. Copy it again from Your Applications → API Keys/,
  streams: ['people', 'accounts', 'cadences', 'cadence_memberships', 'calls', 'emails', 'notes', 'users', 'steps', 'person_stages'],
  // Records changed since the start date (people 20, accounts 10, cadences
  // 5, memberships 20, calls 30 and notes 10 are older); users, steps and
  // person stages whole.
  first: { people: 240, accounts: 140, cadences: 25, cadence_memberships: 300, calls: 150, emails: 210, notes: 80, users: 12, steps: 120, person_stages: 6 },
  // In each incremental stream, the last record of the first sync, read
  // again (the saved cursor keeps milliseconds, Salesloft microseconds), and
  // the new and changed ones: a new person and one changed; a new account and
  // one renamed; a cadence renamed; two new memberships; three new calls; two
  // new emails and one opened; a new note. A new user; the rest whole.
  second: { people: 3, accounts: 3, cadences: 2, cadence_memberships: 3, calls: 4, emails: 4, notes: 2, users: 13, steps: 120, person_stages: 6 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.people'), 241);
    assert.equal(await n("SELECT count(*) AS n FROM raw.people WHERE updated_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing changed before the start date');
    const [p] = await warehouse("SELECT title, person_stage_id::INTEGER AS stage, account_id::INTEGER AS account, custom_fields->>'Source' AS src, typeof(updated_at) AS ty, (counts->>'emails_sent')::INTEGER AS sent FROM raw.people WHERE id = 1100");
    assert.deepEqual(p, { title: 'VP Sales', stage: 4, account: 500, src: 'Webinar', ty: 'TIMESTAMP WITH TIME ZONE', sent: 2 });
    const [a] = await warehouse('SELECT name, people_count::INTEGER AS people, account_stage_id::INTEGER AS stage FROM raw.accounts WHERE id = 540');
    assert.deepEqual(a, { name: 'Company 40 Renamed', people: 1, stage: 2 });
    assert.equal((await warehouse('SELECT name FROM raw.cadences WHERE id = 310'))[0].name, 'Cadence 10 (new copy)');
    const [m] = await warehouse("SELECT cadence_id::INTEGER AS cadence, person_id::INTEGER AS person, current_state FROM raw.cadence_memberships WHERE id = 7023");
    assert.deepEqual(m, { cadence: 323, person: 1023, current_state: 'completed' });
    const [c] = await warehouse("SELECT duration::INTEGER AS d, disposition, called_person_id::INTEGER AS person, json_array_length(recordings)::INTEGER AS recs FROM raw.calls WHERE id = 20033");
    assert.deepEqual(c, { d: 53, disposition: 'Connected', person: 1033, recs: 1 });
    assert.equal((await warehouse('SELECT views::INTEGER AS v FROM raw.emails WHERE id = 30100'))[0].v, 9);
    assert.equal(await n("SELECT count(*) AS n FROM raw.notes WHERE associated_type = 'account'"), 27);
    assert.equal((await warehouse("SELECT role_id FROM raw.users WHERE id = 1"))[0].role_id, 'Admin');
    // Requests: the key as a Bearer token; each changed stream asked for
    // updated_at[gte] oldest change first, the next page from the last
    // record's time (to the microsecond), never a page number.
    assert.deepEqual(requests.filter((r) => r.headers.authorization !== `Bearer ${api.apiKey}`).map((r) => r.headers.authorization), ['Bearer wrong-key-for-tests']);
    const people = requests.filter((r) => r.path === '/v2/people');
    assert.ok(people.every((r) => r.query.get('sort_by') === 'updated_at' && r.query.get('sort_direction') === 'ASC' && r.query.get('per_page') === '100' && !r.query.has('page')));
    assert.deepEqual(people.map((r) => r.query.get('updated_at[gte]')), ['2025-01-01T00:00:00.000Z', '2025-01-25T18:07:00.000456Z', '2025-02-19T12:07:00.000456Z', '2025-03-01T18:07:00.000Z']);
    const members = requests.filter((r) => r.path === '/v2/cadence_memberships');
    assert.equal(members.length, 5, 'four pages, then one');
    const steps = requests.filter((r) => r.path === '/v2/steps');
    assert.deepEqual(steps.map((r) => r.query.get('page')), ['1', '2', '1', '2']);
    assert.ok(requests.filter((r) => r.path === '/v2/cadences').length >= 3, 'cadences were rate limited once (429) and asked again');
  },
});
