'use strict';
// End to end against the recorded Box API (tests/recorded/boxApi.js), signed
// in with the client credentials grant as the enterprise's service account,
// and reading one user's content with the As-User header: check, discover,
// a first sync of every stream into a DuckDB warehouse (with one rate limit
// answer on the way, marker and offset paging, and an events page shorter
// than the limit while more remain), then new and changed files, a new user,
// a new collaboration and new events, and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBoxApi, ORIGIN } = require('./recorded/boxApi');
const connector = require('../main');

const api = createBoxApi();
const config = { auth_type: 'client_credentials', client_id: ` ${api.clientId} `, client_secret: api.clientSecret, subject_type: 'enterprise', subject_id: ` ${api.enterprise} `, as_user_id: ` ${api.asUser} `, folder_id: '0', start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Box',
  type: 'source-box',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: () => api.advance() },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /The client credentials are invalid/,
  streams: ['users', 'groups', 'group_memberships', 'folder_items', 'collaborations', 'trashed_items', 'events', 'webhooks', 'retention_policies', 'metadata_templates'],
  first: { users: 1200, groups: 25, group_memberships: 1582, folder_items: 1554, collaborations: 6, trashed_items: 20, events: 1400, webhooks: 3, retention_policies: 4, metadata_templates: 5 },
  // Folder items: the whole tree is walked again and only items changed on
  // or after the saved cursor are kept (2 new files, their folder, 1 changed
  // file and the newest item of the first sync). Events: created_after is
  // inclusive, so the newest event comes again.
  second: { users: 1201, groups: 25, group_memberships: 1582, folder_items: 5, collaborations: 7, trashed_items: 20, events: 5, webhooks: 3, retention_policies: 4, metadata_templates: 5 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.folder_items'), 1556);
    assert.equal(await n("SELECT count(*) AS n FROM raw.folder_items WHERE type = 'folder'"), 16);
    assert.equal(await n("SELECT count(*) AS n FROM raw.folder_items WHERE type = 'web_link' AND url LIKE 'https://intranet.acme.example/%'"), 2);
    assert.equal(await n("SELECT count(*) AS n FROM raw.folder_items WHERE path LIKE '/Archive/%' AND type = 'file' AND folder_id = (SELECT id FROM raw.folder_items WHERE path = '/Archive')"), 1200);
    const [changed] = await warehouse("SELECT name, path, parent_id, folder_id, size, sequence_id, owned_by_login, shared_link_url FROM raw.folder_items WHERE id = '900003'");
    assert.deepEqual({ ...changed, size: Number(changed.size) }, { name: 'document-3.pdf', path: '/document-3.pdf', parent_id: '0', folder_id: '0', size: 4106, sequence_id: '4', owned_by_login: 'user5@acme.example', shared_link_url: null });
    const [shared] = await warehouse("SELECT shared_link_url, shared_link_access FROM raw.folder_items WHERE id = '900000'");
    assert.deepEqual(shared, { shared_link_url: 'https://acme.app.box.com/s/recorded0', shared_link_access: 'company' });
    const [ev] = await warehouse("SELECT event_type, created_at::VARCHAR AS at, source_type, source_id FROM raw.events WHERE event_id LIKE '%00001'");
    assert.deepEqual(ev, { event_type: 'UPLOAD', at: '2025-01-01 00:30:00+00', source_type: 'file', source_id: '900001' });
    const [pending] = await warehouse("SELECT status, invite_email, accessible_by_id, folder_id FROM raw.collaborations WHERE id = '800005'");
    assert.equal(pending.status, 'pending');
    assert.equal(pending.invite_email, 'outside@partner.example');
    assert.equal(pending.accessible_by_id, null);
    const [u] = await warehouse("SELECT login, role, enterprise_id, notification_email FROM raw.users WHERE id = '20000000'");
    assert.deepEqual(u, { login: 'user0@acme.example', role: 'admin', enterprise_id: '1234567', notification_email: 'notify0@acme.example' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.group_memberships WHERE group_id = '40024'"), 1050);
    const box = requests.filter((r) => r.path.startsWith('/2.0/'));
    const content = box.filter((r) => r.path.startsWith('/2.0/folders/'));
    assert.ok(content.every((r) => r.headers['as-user'] === api.asUser), 'content requests carry the trimmed As-User');
    assert.ok(box.filter((r) => !r.path.startsWith('/2.0/folders/')).every((r) => !r.headers['as-user']), 'admin requests do not');
    assert.ok(requests.some((r) => r.path.endsWith('/items') && r.query.get('marker')), 'a folder was read on with its marker');
    assert.ok(requests.some((r) => r.path === '/2.0/groups/40024/memberships' && r.query.get('offset') === '1000'), 'memberships were read on by offset');
    const firstEvents = requests.find((r) => r.path === '/2.0/events');
    assert.equal(firstEvents.query.get('created_after'), '2025-01-01T00:00:00Z');
    assert.match(firstEvents.query.get('created_before'), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    const token = requests.find((r) => r.path === '/oauth2/token');
    assert.deepEqual({ type: token.body.box_subject_type, id: token.body.box_subject_id }, { type: 'enterprise', id: api.enterprise });
  },
});
