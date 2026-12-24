'use strict';
// End to end against recorded Constant Contact responses
// (tests/recorded/constantContactApi.js, written by hand from Constant
// Contact's V3 API reference, not captured from a real account): the token
// endpoint and the V3 API. Check, discover, a first sync of every stream into
// a DuckDB warehouse (with one rate limit answer on the way), then new,
// changed and deleted records and an incremental sync. Between the syncs the
// access token is forgotten and the refresh token the user pasted no longer
// works (Constant Contact replaced it), so the second sync signs in only with
// the newest refresh token the hook kept. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createConstantContactApi, ORIGIN, AUTH_ORIGIN } = require('./recorded/constantContactApi');
const hooks = require('../hooks');
const connector = require('../main');

const api = createConstantContactApi();
const config = { client_id: ` ${api.clientId} `, client_secret: api.clientSecret, refresh_token: api.refreshToken, start_date: '2025-01-01', include_deleted_contacts: true };

runRecordedApiSuite({
  name: 'Constant Contact',
  type: 'source-constant-contact',
  connector,
  api: {
    origins: { [ORIGIN]: api.handler, [AUTH_ORIGIN]: api.tokenHandler },
    advance: () => {
      api.advance();
      hooks.forgetAccessTokens();
      assert.ok(!api.validRefreshTokens().includes(api.refreshToken), 'the pasted refresh token was replaced');
    },
  },
  config,
  badConfig: { ...config, refresh_token: 'sample-refresh-token-expired' },
  badMessage: /Constant Contact refused the sign-in/,
  streams: ['contacts', 'contact_lists', 'contact_tags', 'custom_fields', 'segments', 'email_campaigns', 'email_campaign_summaries'],
  // Contacts changed since the start date (60 of 1,300 are older, deleted
  // ones included), all lists, tags, custom fields and segments, campaigns
  // changed since the start date (20 older) and every sent campaign summary.
  first: { contacts: 1240, contact_lists: 12, contact_tags: 40, custom_fields: 8, segments: 30, email_campaigns: 120, email_campaign_summaries: 112 },
  // Two new contacts, one changed and one deleted; a new campaign and one
  // sent; the rest read whole (a new list, tag and summary).
  second: { contacts: 4, contact_lists: 13, contact_tags: 41, custom_fields: 8, segments: 30, email_campaigns: 2, email_campaign_summaries: 113 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE deleted_at IS NOT NULL AND contact_id = 'c0ffee00-0000-4000-' || lpad('600', 12, '0')"), 1, "the deleted contact is kept with deleted_at");
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE job_title = 'Manager'"), 1, "the changed contact");
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE email_address LIKE 'person%@example.com'"), await n("SELECT count(*) AS n FROM raw.contacts"));
    assert.equal(await n("SELECT count(*) AS n FROM raw.email_campaigns WHERE current_status = 'Done' AND campaign_id IN (SELECT campaign_id FROM raw.email_campaign_summaries)") > 0, true);
    const tokens = requests.filter((r) => r.path === "/oauth2/default/v1/token");
    assert.ok(tokens.length >= 2, "signed in on each sync");
    assert.ok(tokens.every((r) => r.headers.authorization.startsWith("Basic ")), "API key and secret as Basic sign-in");
    const contacts = requests.filter((r) => r.path === "/v3/contacts" && !r.query.has("cursor"));
    assert.equal(contacts[0].query.get("updated_after"), "2025-01-01T00:00:00.000Z");
    assert.ok(contacts.every((r) => r.query.get("status") === "all" && r.query.get("limit") === "500"));
    assert.ok(requests.some((r) => r.path === "/v3/contacts" && r.query.has("cursor")), "contacts were paged by cursor");
    assert.ok(requests.some((r) => r.path === "/v3/contact_tags" && r.query.has("cursor")), "the internal next link of tags was turned into a /v3 address");
    const emails = requests.filter((r) => r.path === "/v3/emails" && r.query.has("after_date"));
    assert.equal(emails[0].query.get("after_date"), "2025-01-01T00:00:00.000Z");
    assert.ok(requests.filter((r) => r.path.startsWith("/v3/")).every((r) => r.headers.authorization.startsWith("Bearer sample-access-token")));
  },
});
