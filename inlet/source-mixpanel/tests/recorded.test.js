'use strict';
// End to end against recorded Mixpanel responses (tests/recorded/mixpanelApi.js):
// check, refused credentials, discover, a first sync of every stream into a
// DuckDB warehouse (with one rate limit answer on the way), then new and
// late events and profiles seen again, and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMixpanelApi } = require('./recorded/mixpanelApi');
const connector = require('../main');

const api = createMixpanelApi();

runRecordedApiSuite({
  name: 'Mixpanel',
  type: 'source-mixpanel',
  connector,
  api: { origins: { 'https://mixpanel.com': api.query, 'https://data.mixpanel.com': api.data }, advance: api.advance },
  config: api.config,
  badConfig: { ...api.config, secret: 'wrong' },
  badMessage: /Mixpanel refused the request: Invalid username or secret/,
  streams: ['events', 'profiles', 'cohorts', 'annotations'],
  // Events: 20 days, 30 to 50 a day, in three 7-day windows; profiles: 2,350
  // in three pages of 1,000.
  first: { events: 800, profiles: 2350, cohorts: 3, annotations: 4 },
  // Events: the last four days again (three days read again, from the day of
  // the newest event), 3 late and 6 new; profiles: those seen since a day
  // before the newest $last_seen, 4 seen today and 2 new.
  second: { events: 179, profiles: 65, cohorts: 3, annotations: 4 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 809);
    assert.equal(await n('SELECT count(*) AS n FROM raw.profiles'), 2352);
    assert.equal(await n("SELECT count(*) AS n FROM raw.events WHERE length(insert_id) = 40"), 40, 'events without $insert_id get a key from their line');
    const [e] = await warehouse("SELECT event, json_extract_string(properties, '$.plan') AS plan, epoch(processed_at) - epoch(\"time\") AS lag FROM raw.events WHERE distinct_id = 'user-102' ORDER BY \"time\" DESC LIMIT 1");
    assert.deepEqual([e.event, e.plan], ['Added to Cart', 'free']);
    assert.ok(Number(e.lag) >= 1.5 && Number(e.lag) < 2.5, 'processed_at from mp_processing_time_ms');
    const [p] = await warehouse("SELECT distinct_id, email, strftime(last_seen, '%H') AS hour FROM raw.profiles WHERE distinct_id = '100010'");
    assert.deepEqual([p.distinct_id, p.email, p.hour], ['100010', 'person10@example.com', '10']);
    const exports = requests.filter((q) => q.path === '/api/2.0/export');
    assert.ok(exports.every((q) => q.query.get('project_id') === api.config.project_id), 'project_id goes with every export');
    const engage = requests.filter((q) => q.path === '/api/query/engage');
    assert.ok(engage.some((q) => q.body.page === '2' && q.body.session_id), 'engage pages with session_id and page');
    assert.match(engage[engage.length - 1].body.where, /^properties\["\$last_seen"\] >= datetime\("/);
  },
});
