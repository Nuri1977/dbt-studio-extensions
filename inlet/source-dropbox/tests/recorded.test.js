'use strict';
// End to end against the recorded Dropbox API (tests/recorded/dropboxApi.js),
// signed in as a team app with a refresh token and reading one member's
// files with Dropbox-API-Select-User: check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way and
// an empty activity log page that still has more), then new, changed and
// deleted files, a new shared link, file request, members and events, and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createDropboxApi, ORIGIN } = require('./recorded/dropboxApi');
const connector = require('../main');

const api = createDropboxApi();
const config = { auth_type: 'oauth', app_key: ` ${api.appKey} `, app_secret: api.appSecret, refresh_token: api.teamRefresh, account_type: 'team', team_member_id: ` ${api.member} `, folder_path: '', start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Dropbox',
  type: 'source-dropbox',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: () => api.advance() },
  config,
  badConfig: { ...config, refresh_token: 'recorded-dropbox-expired' },
  badMessage: /refresh token is malformed/,
  streams: ['account', 'space_usage', 'files', 'shared_links', 'shared_folders', 'file_requests', 'team_info', 'team_members', 'team_groups', 'team_events'],
  first: { account: 1, space_usage: 1, files: 2600, shared_links: 150, shared_folders: 30, file_requests: 12, team_info: 1, team_members: 1250, team_groups: 40, team_events: 3000 },
  // Files: the whole tree is listed again and only files saved on or after
  // the saved cursor are kept (3 new, 2 changed and the newest of the first
  // sync), with the 40 folders, which have no modification time. Events:
  // the start time is inclusive, so the newest event comes again.
  second: { account: 1, space_usage: 1, files: 46, shared_links: 151, shared_folders: 30, file_requests: 13, team_info: 1, team_members: 1252, team_groups: 40, team_events: 6 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.files'), 2603);
    assert.equal(await n("SELECT count(*) AS n FROM raw.files WHERE type = 'folder'"), 40);
    const [changed] = await warehouse("SELECT name, path_display, size, rev, parent_shared_folder_id, read_only FROM raw.files WHERE id = 'id:recordedFile000005'");
    assert.equal(changed.rev.slice(0, 10), 'b2d20cf1ee');
    assert.equal(changed.parent_shared_folder_id, '84528192421');
    assert.equal(changed.read_only, false);
    const [folder] = await warehouse("SELECT shared_folder_id FROM raw.files WHERE id = 'id:recordedFolder0'");
    assert.equal(folder.shared_folder_id, '84528192421');
    assert.equal(await n('SELECT count(*) AS n FROM raw.team_events'), 3005);
    assert.equal(await n("SELECT count(*) AS n FROM raw.team_members WHERE status = 'removed'"), 50);
    const [admin] = await warehouse(`SELECT role, status, email FROM raw.team_members WHERE team_member_id = '${api.member}'`);
    assert.deepEqual(admin, { role: 'team_admin', status: 'active', email: 'member0@acme.example' });
    const [usage] = await warehouse('SELECT allocation_type, allocated, team_used FROM raw.space_usage');
    assert.deepEqual({ ...usage, allocated: Number(usage.allocated), team_used: Number(usage.team_used) }, { allocation_type: 'team', allocated: 10000000000000, team_used: 3141592650 });
    const [ev] = await warehouse("SELECT event_type, event_category, json_extract_string(actor, '$.user.email') AS email FROM raw.team_events ORDER BY timestamp LIMIT 1");
    assert.deepEqual(ev, { event_type: 'file_preview', event_category: 'file_operations', email: 'member0@acme.example' });
    const rpc = requests.filter((r) => r.path.startsWith('/2/'));
    assert.ok(rpc.every((r) => r.method === 'POST'), 'every route is a POST');
    assert.ok(rpc.filter((r) => r.path.startsWith('/2/team')).every((r) => !r.headers['dropbox-api-select-user']), 'team routes are sent without Select-User');
    assert.ok(rpc.filter((r) => !r.path.startsWith('/2/team')).every((r) => r.headers['dropbox-api-select-user'] === api.member), 'member routes name the trimmed member');
    assert.ok(requests.some((r) => r.path === '/2/files/list_folder/continue'), 'the file listing was read on with its cursor');
    const firstEvents = requests.find((r) => r.path === '/2/team_log/get_events');
    assert.equal(firstEvents.body.time.start_time, '2025-01-01T00:00:00Z');
    assert.match(firstEvents.body.time.end_time, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  },
});
