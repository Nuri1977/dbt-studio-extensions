'use strict';
// End to end against recorded Zoho Desk responses (tests/recorded/zohoDeskApi.js,
// written by hand from Zoho Desk's API reference, not captured from a real
// organization): Zoho's accounts server and the Desk API v1. Check, discover,
// a first sync of every stream into a DuckDB warehouse (with one rate limit
// answer on the way), then new and changed records and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createZohoDeskApi, ORIGIN, AUTH_ORIGIN } = require('./recorded/zohoDeskApi');
const connector = require('../main');
const hooks = require('../hooks');

const api = createZohoDeskApi();
hooks.forgetAccessTokens();
const config = { data_center: 'us', org_id: ` ${api.orgId} `, client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken, start_date: '2025-01-01', window_days: 30 };

runRecordedApiSuite({
  name: 'Zoho Desk',
  type: 'source-zoho-desk',
  connector,
  api: { origins: { [AUTH_ORIGIN]: api.token, [ORIGIN]: api.api }, advance: api.advance },
  config,
  badConfig: { ...config, refresh_token: 'sample-refresh-token-wrong' },
  badMessage: /Zoho refused the sign-in: invalid_code/,
  streams: ['tickets', 'contacts', 'accounts', 'agents', 'departments', 'products', 'tasks'],
  // Tickets changed since the start date (40 of 330 are older), searched 30
  // days of changes at a time; every other list whole (204 past the end).
  first: { tickets: 290, contacts: 250, accounts: 120, agents: 14, departments: 3, products: 25, tasks: 140 },
  // Three new tickets, two changed, and the newest ticket of the last sync
  // again (both ends of modifiedTimeRange are included); the rest whole.
  second: { tickets: 6, contacts: 251, accounts: 120, agents: 15, departments: 3, products: 25, tasks: 140 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n("SELECT count(*) AS n FROM raw.tickets"), 293);
    assert.equal(await n("SELECT count(*) AS n FROM raw.tickets WHERE modified_time < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, "nothing changed before the start date");
    const [t] = await warehouse("SELECT status, status_type, closed_time IS NOT NULL AS closed, custom_fields->>'cf_plan' AS plan, thread_count::INTEGER AS threads, typeof(modified_time) AS ty FROM raw.tickets WHERE ticket_number = '1200'");
    assert.deepEqual(t, { status: "Closed", status_type: "Closed", closed: true, plan: "Enterprise", threads: 1, ty: "TIMESTAMP WITH TIME ZONE" });
    assert.equal((await warehouse("SELECT priority FROM raw.tickets WHERE ticket_number = '1100'"))[0].priority, "High");
    assert.equal(await n("SELECT count(*) AS n FROM raw.agents WHERE status = 'DISABLED'"), 1);
    assert.equal((await warehouse("SELECT json_array_length(department_ids)::INTEGER AS n FROM raw.products WHERE product_code = 'P-3'"))[0].n, 1);
    // Requests: the token in a Zoho-oauthtoken header and the orgId header;
    // searches by window, oldest change first; lists paged with from/limit.
    const desk = requests.filter((r) => r.path.startsWith("/api/v1/"));
    assert.ok(desk.every((r) => /^Zoho-oauthtoken sample-access-token-for-tests-/.test(r.headers.authorization) && r.headers.orgid === "60001234567"));
    const searches = requests.filter((r) => r.path === "/api/v1/tickets/search");
    assert.ok(searches.every((r) => r.query.get("sortBy") === "modifiedTime" && r.query.get("limit") === "100"));
    assert.equal(searches[0].query.get("modifiedTimeRange"), "2025-01-01T00:00:00.000Z,2025-01-31T00:00:00.000Z");
    assert.ok(searches.some((r) => r.query.get("from") === "100"), "a window of more than 100 tickets was paged");
    const contacts = requests.filter((r) => r.path === "/api/v1/contacts");
    assert.deepEqual(contacts.slice(0, 3).map((r) => r.query.get("from")), ["0", "100", "200"]);
  },
});
