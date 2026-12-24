'use strict';
// End to end against recorded Eventbrite responses
// (tests/recorded/eventbriteApi.js, sample data written by hand in the shape
// of Eventbrite's API reference, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new and changed data and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createEventbriteApi, ORIGIN, ORGS } = require('./recorded/eventbriteApi');
const connector = require('../main');

const api = createEventbriteApi();
// Two of the three organizations; the token pasted with spaces around it.
const config = { private_token: ` ${api.token} `, organization_ids: `${ORGS[0]}, ${ORGS[1]}`, start_date: '2025-01-01', lookback_minutes: 10 };

runRecordedApiSuite({
  name: 'Eventbrite',
  type: 'source-eventbrite',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, private_token: 'wrong' },
  badMessage: /Eventbrite refused the private token \(The OAuth token you provided was invalid\.\)/,
  streams: ['organizations', 'events', 'venues', 'ticket_classes', 'attendees', 'orders', 'categories'],
  // Two organizations; their 150 events (every status), the first one's 12
  // venues, one or two ticket classes per event, the first one's attendees
  // and orders since the start date, and the categories.
  first: { organizations: 2, events: 150, venues: 12, ticket_classes: 201, attendees: 1800, orders: 900, categories: 4 },
  // Attendees and orders changed since the saved cursor less 10 minutes:
  // the newest one already read, the new ones and the changed ones. The rest
  // read whole (a new event with two ticket classes).
  second: { organizations: 2, events: 151, venues: 12, ticket_classes: 203, attendees: 9, orders: 5, categories: 4 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.token}` || r.headers.authorization === 'Bearer wrong'), 'the token on every request, trimmed');
    const events = requests.filter((r) => r.path === `/v3/organizations/${ORGS[0]}/events/`);
    assert.equal(events[0].query.get('continuation'), null);
    assert.ok(events.every((r) => r.query.get('status') === 'all' && r.query.get('page_size') === '200' && r.query.get('order_by') === 'created_asc'));
    const attendees = requests.filter((r) => r.path === `/v3/organizations/${ORGS[0]}/attendees/`);
    assert.equal(attendees[0].query.get('changed_since'), '2025-01-01T00:00:00Z', 'the start date on the first sync');
    assert.ok(attendees.some((r) => r.query.get('continuation')), 'attendees paged with the continuation');
    assert.match(attendees[attendees.length - 1].query.get('changed_since'), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, 'whole seconds with Z');
    assert.ok(!requests.some((r) => r.path.includes(ORGS[2])), 'the third organization is not read');
    assert.equal(await n('SELECT count(*) AS n FROM raw.attendees'), 1806);
    const [a] = await warehouse("SELECT status, checked_in, email, gross, currency, typeof(changed) AS ty FROM raw.attendees WHERE id = '3000000010'");
    assert.deepEqual(a, { status: 'Checked In', checked_in: true, email: 'guest10@example.com', gross: 15, currency: 'EUR', ty: 'TIMESTAMP WITH TIME ZONE' });
    const [e] = await warehouse("SELECT name, organization_id, timezone, start_local, venue_id IS NULL AS online, start_utc::VARCHAR AS start FROM raw.events WHERE id = '700000000004'");
    assert.deepEqual(e, { name: 'Meetup 0-4', organization_id: ORGS[0], timezone: 'Europe/Berlin', start_local: '2025-01-09T01:00:00', online: true, start: '2025-01-09 00:00:00+00' });
    const [t] = await warehouse("SELECT name, cost, fee, currency FROM raw.ticket_classes WHERE id = '70000000000302'");
    assert.deepEqual(t, { name: 'VIP', cost: 50, fee: 1.5, currency: 'EUR' });
    const [v] = await warehouse("SELECT city, latitude FROM raw.venues WHERE id = '900003'");
    assert.deepEqual(v, { city: 'Berlin', latitude: 52.52 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.orders WHERE status = 'refunded'"), 20);
  },
});
