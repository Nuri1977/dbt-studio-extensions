'use strict';
// End to end against recorded Miro responses (tests/recorded/miroApi.js,
// written by hand from Miro's API reference, not captured from a real team):
// Miro's token endpoint and the REST API v2, with the Enterprise endpoints.
// Check, discover, a first sync of every stream into a DuckDB warehouse
// (with one rate limit answer on the way), then new and changed data and an
// incremental sync. Between the syncs the access token is forgotten, and the
// refresh token the user pasted no longer works (Miro replaced it), so the
// second sync only signs in with the newest refresh token the hook kept.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMiroApi, ORIGIN } = require('./recorded/miroApi');
const hooks = require('../hooks');
const connector = require('../main');

const api = createMiroApi();
const config = { auth_type: 'oauth', client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken, team_id: ` ${api.team} `, org_id: api.org, audit_days: 89 };

runRecordedApiSuite({
  name: 'Miro',
  type: 'source-miro',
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
  badConfig: { ...config, refresh_token: 'recorded-miro-refresh-expired' },
  badMessage: /Miro refused the sign-in: Refresh token is invalid or expired\. .*paste the new refresh token/,
  streams: ['boards', 'board_members', 'board_items', 'frames', 'tags', 'connectors', 'organization_members', 'teams', 'team_members', 'audit_logs'],
  // 55 boards, every item (51 on the boards with the most, so two pages),
  // and the audit logs of the last 89 days.
  first: { boards: 55, board_members: 109, board_items: 1485, frames: 176, tags: 54, connectors: 81, organization_members: 230, teams: 3, team_members: 422, audit_logs: 356 },
  // Everything but the audit logs is read whole: a new board with four items
  // (one a frame), two new items and an edited one on board 1, a new tag and
  // a new member. Audit logs: the five new ones, and the newest of the first
  // sync again (createdAfter is taken as inclusive here).
  second: { boards: 56, board_members: 110, board_items: 1491, frames: 177, tags: 55, connectors: 81, organization_members: 231, teams: 3, team_members: 422, audit_logs: 6 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.board_items'), 1491, 'full refresh replaces the items');
    const [edited] = await warehouse("SELECT type, content, parent_id IS NULL AS top, typeof(modified_at) AS ty FROM raw.board_items WHERE board_id = 'uXjVO000001=' AND id = '34587640001' || '00000001'");
    assert.deepEqual(edited, { type: 'sticky_note', content: '<p>Idea 1 (edited)</p>', top: true, ty: 'TIMESTAMP WITH TIME ZONE' });
    const [card] = await warehouse("SELECT title, data->>'dueDate' AS due, parent_id, width FROM raw.board_items WHERE board_id = 'uXjVO000004=' AND type = 'card' ORDER BY id LIMIT 1");
    assert.deepEqual(card, { title: 'Task 4', due: '2025-09-01T00:00:00Z', parent_id: '3458764000400000000', width: 199 });
    const [frame] = await warehouse("SELECT title, format, frame_type, fill_color, width FROM raw.frames WHERE board_id = 'uXjVO000002=' ORDER BY id LIMIT 1");
    assert.deepEqual(frame, { title: 'Frame 0', format: 'custom', frame_type: 'freeform', fill_color: '#ffffffff', width: 1920 });
    const [b] = await warehouse("SELECT name, team_id, owner_name, sharing_access, team_access, current_user_role, policy->'permissionsPolicy'->>'copyAccess' AS copy FROM raw.boards WHERE id = 'uXjVO000005='");
    assert.deepEqual(b, { name: 'Board 5', team_id: api.team, owner_name: 'User 5', sharing_access: 'view', team_access: 'edit', current_user_role: 'editor', copy: 'team_editors' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.connectors WHERE shape = 'elbowed'"), 13);
    assert.equal(await n('SELECT count(*) AS n FROM raw.audit_logs'), 361);
    const [log] = await warehouse("SELECT event, category, created_by_email, ip, team_name FROM raw.audit_logs WHERE id = '00000449-aaaa-4bbb-8ccc-000000000449'");
    assert.deepEqual(log, { event: 'board_shared', category: 'boards', created_by_email: 'user9@example.com', ip: '203.0.113.199', team_name: 'Product team' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.organization_members WHERE NOT active"), 10);
    assert.equal(await n("SELECT count(*) AS n FROM raw.team_members WHERE role = 'admin'"), 3);

    const signed = requests.filter((r) => r.path.startsWith('/v2/'));
    assert.ok(signed.every((r) => /^Bearer recorded-miro-access-\d+$/.test(r.headers.authorization)));
    const boards = signed.filter((r) => r.path === '/v2/boards');
    assert.ok(boards.every((r) => r.query.get('team_id') === api.team && r.query.get('limit') === '50'), 'boards of the team, 50 a page; the team ID trimmed');
    assert.ok(boards.some((r) => r.query.get('offset') === '50'), 'boards were paged by offset');
    assert.ok(signed.some((r) => r.path === '/v2/boards/uXjVO000004%3D/items' && r.query.get('cursor')), 'items were paged by cursor, the board ID escaped');
    assert.ok(signed.filter((r) => r.path.endsWith('/items')).every((r) => r.query.get('limit') === '50'));
    const logs = signed.filter((r) => r.path === '/v2/audit/logs');
    assert.ok(logs.every((r) => r.query.get('sorting') === 'ASC' && r.query.get('limit') === '100' && r.query.get('createdBefore')));
    assert.ok(Math.abs(Date.parse(logs[0].query.get('createdAfter')) - (Date.now() - 89 * 86400000)) < 10 * 60000, 'the first sync reads 89 days back');
    assert.ok(logs.filter((r) => r.query.get('cursor')).length >= 3, 'audit logs were paged');
    const tokens = requests.filter((r) => r.path === '/v1/oauth/token');
    assert.ok(tokens.every((r) => r.body.grant_type === 'refresh_token' && r.body.client_id === api.clientId && r.body.client_secret === api.clientSecret));
    assert.notEqual(tokens[tokens.length - 1].body.refresh_token, api.refreshToken, 'the second sync signed in with the refresh token the hook kept');
  },
});
