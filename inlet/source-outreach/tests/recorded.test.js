'use strict';
// End to end against recorded Outreach responses (tests/recorded/outreachApi.js):
// Outreach's token endpoint and the REST API v2. Check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer on
// the way), then new and changed records and an incremental sync. Between
// the syncs the access token is forgotten, and the refresh token the user
// pasted no longer works (Outreach replaced it), so the second sync only
// signs in with the newest refresh token the hook kept. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createOutreachApi, ORIGIN } = require('./recorded/outreachApi');
const hooks = require('../hooks');
const connector = require('../main');

const api = createOutreachApi();
const config = { client_id: ` ${api.clientId} `, client_secret: api.clientSecret, refresh_token: api.refreshToken, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Outreach',
  type: 'source-outreach',
  connector,
  api: {
    origins: { [ORIGIN]: api.handler },
    advance: () => {
      api.advance();
      hooks.forgetAccessTokens();
      assert.ok(!api.validRefreshTokens().includes(api.refreshToken), 'the pasted refresh token was replaced');
    },
  },
  config,
  badConfig: { ...config, refresh_token: 'recorded-outreach-refresh-expired' },
  badMessage: /Outreach refused the sign-in: The provided authorization grant is invalid.*paste the new refresh token/,
  streams: ['prospects', 'accounts', 'opportunities', 'sequences', 'sequence_states', 'mailings', 'calls', 'tasks', 'users', 'stages'],
  // 100 of the 2,500 prospects were last changed before the start date.
  first: { prospects: 2400, accounts: 600, opportunities: 300, sequences: 25, sequence_states: 1800, mailings: 3200, calls: 900, tasks: 1400, users: 30, stages: 8 },
  // filter[updatedAt]=<cursor>..inf is inclusive, so the newest record of
  // each incremental stream comes again.
  second: { prospects: 6, accounts: 2, opportunities: 2, sequences: 25, sequence_states: 3, mailings: 4, calls: 2, tasks: 3, users: 31, stages: 8 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.prospects'), 2403);
    const [p] = await warehouse("SELECT first_name, title, email_opted_out, account_id::INTEGER AS account_id, owner_id::INTEGER AS owner_id, stage_id::INTEGER AS stage_id, persona_id::INTEGER AS persona_id, json_extract_string(emails, '$[0]') AS email, json_extract_string(custom_fields, '$.custom1') AS tier, updated_at > TIMESTAMPTZ '2026-01-01' AS changed FROM raw.prospects WHERE id = 152");
    assert.deepEqual(p, { first_name: 'First151', title: 'CTO', email_opted_out: true, account_id: 152, owner_id: 2, stage_id: 8, persona_id: null, email: 'p151@example.com', tier: 'Tier 1', changed: true });
    const [t] = await warehouse('SELECT completed, state, completer_id::INTEGER AS completer_id, subject_type, subject_id::INTEGER AS subject_id FROM raw.tasks WHERE id = 11');
    assert.deepEqual(t, { completed: true, state: 'complete', completer_id: 1, subject_type: 'account', subject_id: 11 });
    const [o] = await warehouse('SELECT probability::INTEGER AS probability, amount::DOUBLE AS amount, opportunity_stage_id::INTEGER AS opportunity_stage_id FROM raw.opportunities WHERE id = 6');
    assert.deepEqual(o, { probability: 90, amount: 25000, opportunity_stage_id: 6 });
    const [c] = await warehouse('SELECT from_number, direction, call_disposition_id::INTEGER AS call_disposition_id FROM raw.calls WHERE id = 1');
    assert.deepEqual(c, { from_number: '+12065550100', direction: 'inbound', call_disposition_id: 1 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.stages WHERE stage_order = 1'), 1);
    const v2 = requests.filter((r) => r.path.startsWith('/api/v2/'));
    assert.ok(v2.filter((r) => r.path === '/api/v2/prospects').some((r) => r.query.get('page[after]') && JSON.parse(Buffer.from(r.query.get('page[after]'), 'base64url').toString()).offset === 2000), 'the third page of prospects was read');
    assert.ok(v2.filter((r) => r.path === '/api/v2/prospects').every((r) => r.query.get('filter[updatedAt]').endsWith('..inf') && r.query.get('sort') === 'updatedAt'), 'prospects are filtered and sorted by updatedAt');
    assert.ok(v2.some((r) => r.path === '/api/v2/prospects' && r.query.get('filter[updatedAt]') === '2025-01-01T00:00:00.000Z..inf'), 'the first sync starts at the start date');
    assert.ok(v2.filter((r) => r.path === '/api/v2/users').every((r) => !r.query.get('filter[updatedAt]')), 'users are read whole');
    assert.ok(v2.every((r) => r.query.get('page[size]') && r.query.get('count') === 'false'), 'page[size] and count=false are sent');
    assert.ok(requests.filter((r) => r.path === '/oauth/token').every((r) => r.body.client_id === api.clientId), 'the client ID is trimmed and sent in the form');
  },
});
