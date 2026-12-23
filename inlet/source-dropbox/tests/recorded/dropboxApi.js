'use strict';
// Recorded Dropbox API v2 for the tests, written by hand in the shape of
// Dropbox's own API reference (the route and type definitions published in
// github.com/dropbox/dropbox-api-spec); not captured from a real account.
//
// It answers the way the API documents: every route is a POST to
// https://api.dropboxapi.com/2/<route> with a JSON body ("null" for a route
// that takes no arguments); lists are read on with the route's /continue
// endpoint and the cursor alone; unions carry their kind in ".tag"; times
// are "YYYY-MM-DDTHH:MM:SSZ". Sign-in is OAuth 2 (/oauth2/token with a
// refresh token, which Dropbox does not replace). A team token reads the
// team routes, and a member's routes only with Dropbox-API-Select-User; a
// user token cannot read the team routes. Errors: 400 as plain text, 401
// and 409 as { error_summary, error }; one 429 with Retry-After.

const ORIGIN = 'https://api.dropboxapi.com';
const APP_KEY = 'recorded-dropbox-app-key';
const APP_SECRET = 'recorded-dropbox-app-secret';
const TEAM_REFRESH = 'recorded-dropbox-team-refresh';
const USER_REFRESH = 'recorded-dropbox-user-refresh';
const MEMBER = 'dbmid:AAHrecordedMember00001';
const ACCOUNT = 'dbid:AAH4f99T0taONIb-OurWxbNQ6ywGRopQngc';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
const ts = (ms) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');
const tag = (t, extra) => ({ '.tag': t, ...(extra || {}) });
const hex = (k, n = 64) => (k.toString(16).padStart(8, '0').repeat(Math.ceil(n / 8))).slice(0, n);

const encode = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const decode = (c) => {
  try {
    return JSON.parse(Buffer.from(String(c), 'base64url').toString('utf8'));
  } catch (e) {
    return null;
  }
};

const createDropboxApi = () => {
  let data;
  let tokens;
  let n;
  let calls;

  const folders = [];
  const file = (k, folder, upd, rev) => {
    const shared = folder.shared;
    return {
      '.tag': 'file',
      name: `report-${k}.pdf`,
      id: `id:recordedFile${String(k).padStart(6, '0')}`,
      client_modified: ts(T0 + k * HOUR - 600000),
      server_modified: ts(upd || T0 + k * HOUR),
      rev: rev || `a1c10ce0dd${hex(k, 6)}`,
      size: 1024 * (k % 97 + 1),
      path_lower: `${folder.path_lower}/report-${k}.pdf`,
      path_display: `${folder.path_display}/report-${k}.pdf`,
      ...(shared ? { sharing_info: { read_only: false, parent_shared_folder_id: shared, modified_by: ACCOUNT }, parent_shared_folder_id: shared } : {}),
      is_downloadable: true,
      has_explicit_shared_members: k % 50 === 0,
      content_hash: hex(k),
      ...(k % 200 === 7 ? { file_lock_info: { is_lockholder: true, lockholder_name: 'Franz Ferdinand', created: ts(T0) } } : {}),
    };
  };

  const build = () => {
    folders.length = 0;
    const entries = [];
    let k = 0;
    for (let a = 0; a < 8; a += 1) {
      const top = { name: `Team ${a}`, path_lower: `/team ${a}`, path_display: `/Team ${a}`, id: `id:recordedFolder${a}`, shared: a === 0 ? '84528192421' : null };
      folders.push(top);
      entries.push({ '.tag': 'folder', name: top.name, path_lower: top.path_lower, path_display: top.path_display, id: top.id, ...(a === 0 ? { shared_folder_id: '84528192421', sharing_info: { read_only: false, shared_folder_id: '84528192421', traverse_only: false, no_access: false } } : {}) });
      for (let f = 0; f < 64; f += 1) entries.push(file((k += 1) - 1, top));
      for (let b = 0; b < 4; b += 1) {
        const sub = { name: `Year ${2021 + b}`, path_lower: `${top.path_lower}/year ${2021 + b}`, path_display: `${top.path_display}/Year ${2021 + b}`, id: `id:recordedFolder${a}_${b}`, shared: top.shared };
        folders.push(sub);
        entries.push({ '.tag': 'folder', name: sub.name, path_lower: sub.path_lower, path_display: sub.path_display, id: sub.id, ...(top.shared ? { parent_shared_folder_id: top.shared, sharing_info: { read_only: false, parent_shared_folder_id: top.shared, traverse_only: false, no_access: false } } : {}) });
        for (let f = 0; f < 64; f += 1) entries.push(file((k += 1) - 1, sub));
      }
    }
    const link = (i) => ({
      '.tag': i % 3 ? 'file' : 'folder',
      url: `https://www.dropbox.com/scl/fi/recorded${i}/report-${i}.pdf?dl=0`,
      id: `id:recordedFile${String(i).padStart(6, '0')}`,
      name: `report-${i}.pdf`,
      path_lower: `/team 1/report-${i}.pdf`,
      link_permissions: { resolved_visibility: tag(i % 4 ? 'public' : 'team_only'), requested_visibility: tag('public'), can_revoke: true, link_access_level: tag('viewer') },
      ...(i % 3 ? { client_modified: ts(T0 + i * HOUR), server_modified: ts(T0 + i * HOUR), rev: `a1c10ce0dd${hex(i, 6)}`, size: 2048 } : {}),
      ...(i % 10 === 0 ? { expires: ts(T0 + 400 * 24 * HOUR) } : {}),
      team_member_info: { team_info: { id: 'dbtid:AAFdgehTzw7WlXhZJsbGCLePe8RvQGYDr-I', name: 'Acme, Inc.' }, display_name: 'Franz Ferdinand', member_id: MEMBER },
    });
    const member = (i) => ({
      profile: {
        team_member_id: i === 0 ? MEMBER : `dbmid:AAHrecordedMember${String(i).padStart(5, '0')}`,
        account_id: `dbid:AAHrecordedAccount${String(i).padStart(5, '0')}`,
        external_id: i % 5 ? undefined : `emp-${i}`,
        email: `member${i}@acme.example`,
        email_verified: true,
        secondary_emails: [],
        status: tag(i % 25 === 24 ? 'removed' : i % 40 === 3 ? 'suspended' : i % 60 === 5 ? 'invited' : 'active'),
        name: { given_name: `Given${i}`, surname: `Surname${i}`, familiar_name: `Given${i}`, display_name: `Given${i} Surname${i}`, abbreviated_name: `G${i % 10}S` },
        membership_type: tag(i % 9 ? 'full' : 'limited'),
        joined_on: ts(T0 - 365 * 24 * HOUR + i * HOUR),
        persistent_id: undefined,
        is_directory_restricted: false,
        profile_photo_url: undefined,
        groups: [`g:recordedGroup${i % 40}`],
        member_folder_id: String(20000000 + i),
      },
      role: tag(i === 0 ? 'team_admin' : i % 100 === 1 ? 'user_management_admin' : 'member_only'),
    });
    const event = (i, at) => ({
      timestamp: ts(at || T0 + i * 45 * 60000),
      event_category: tag(['file_operations', 'sharing', 'logins', 'members'][i % 4]),
      actor: tag('user', { user: tag('team_member', { account_id: `dbid:AAHrecordedAccount${String(i % 1250).padStart(5, '0')}`, display_name: `Given${i % 1250} Surname${i % 1250}`, email: `member${i % 1250}@acme.example`, team_member_id: `dbmid:AAHrecordedMember${String(i % 1250).padStart(5, '0')}` }) }),
      origin: { geo_location: { city: 'Zurich', region: 'Zurich', country: 'CH', ip_address: '192.0.2.1' }, access_method: tag('end_user', { end_user: tag('web', { session_id: `dbwsid:${i}` }) }) },
      involve_non_team_member: i % 4 === 1 && i % 8 === 1,
      context: tag('team_member', { account_id: `dbid:AAHrecordedAccount${String(i % 1250).padStart(5, '0')}`, team_member_id: `dbmid:AAHrecordedMember${String(i % 1250).padStart(5, '0')}` }),
      assets: i % 4 === 0 ? [tag('file', { path: { contextual: `/report-${i}.pdf` }, display_name: `report-${i}.pdf`, file_id: `id:recordedFile${String(i % 2560).padStart(6, '0')}` })] : [],
      event_type: tag(['file_preview', 'shared_content_view', 'login_success', 'member_change_status'][i % 4], { description: ['Previewed files and/or folders', 'Previewed shared file/folder', 'Signed in', 'Changed member status'][i % 4] }),
      details: tag(['file_preview_details', 'shared_content_view_details', 'login_success_details', 'member_change_status_details'][i % 4], { is_emm_managed: false }),
    });
    data = {
      entries,
      links: Array.from({ length: 150 }, (_, i) => link(i)),
      sharedFolders: Array.from({ length: 30 }, (_, i) => ({
        access_type: tag(i === 0 ? 'owner' : i % 3 ? 'editor' : 'viewer'),
        is_inside_team_folder: false,
        is_team_folder: i === 29,
        owner_display_names: [i === 0 ? 'Franz Ferdinand' : `Given${i} Surname${i}`],
        owner_team: { id: 'dbtid:AAFdgehTzw7WlXhZJsbGCLePe8RvQGYDr-I', name: 'Acme, Inc.' },
        ...(i % 7 === 6 ? {} : { path_lower: `/shared ${i}`, path_display: `/Shared ${i}` }),
        name: i === 0 ? 'Team 0' : `Shared ${i}`,
        policy: { member_policy: tag('team'), resolved_member_policy: tag('team'), acl_update_policy: tag('owner'), shared_link_policy: tag('anyone'), viewer_info_policy: tag('enabled') },
        preview_url: `https://www.dropbox.com/scl/fo/recorded${i}`,
        shared_folder_id: i === 0 ? '84528192421' : String(84528192421 + i),
        time_invited: ts(T0 + i * 24 * HOUR),
        access_inheritance: tag('inherit'),
        permissions: [],
      })),
      fileRequests: Array.from({ length: 12 }, (_, i) => ({
        id: `oaCAVmEyrqYnkZX9955Y${i}`,
        url: `https://www.dropbox.com/request/oaCAVmEyrqYnkZX9955Y${i}`,
        title: `Homework submission ${i}`,
        created: ts(T0 + i * 24 * HOUR),
        is_open: i % 4 !== 3,
        file_count: i * 3,
        destination: `/File Requests/Homework ${i}`,
        ...(i % 2 ? { deadline: { deadline: ts(T0 + (30 + i) * 24 * HOUR), ...(i % 3 ? { allow_late_uploads: tag('seven_days') } : {}) } } : {}),
        ...(i % 5 ? { description: 'Please submit your homework here.' } : {}),
      })),
      members: Array.from({ length: 1250 }, (_, i) => member(i)),
      groups: Array.from({ length: 40 }, (_, i) => ({ group_name: `Group ${i}`, group_id: `g:recordedGroup${i}`, member_count: 30 + i, group_management_type: tag(i === 0 ? 'system_managed' : i % 2 ? 'company_managed' : 'user_managed'), ...(i % 5 ? {} : { group_external_id: `ext-${i}` }) })),
      events: Array.from({ length: 3000 }, (_, i) => event(i)),
      fileCount: k,
      event,
      link,
      member,
    };
    tokens = new Map();
    n = 0;
    calls = 0;
  };
  build();

  const text400 = (route, why) => ({ status: 400, text: `Error in call to API function "${route}": ${why}` });
  const err409 = (summary, error) => ({ status: 409, json: { error_summary: summary, error } });
  const page = (list, off, size) => ({ items: list.slice(off, off + size), next: off + size, more: off + size < list.length });

  const USER_ROUTES = ['users/get_current_account', 'users/get_space_usage', 'files/list_folder', 'files/list_folder/continue', 'sharing/list_shared_links', 'sharing/list_folders', 'sharing/list_folders/continue', 'file_requests/list_v2', 'file_requests/list/continue'];
  const TEAM_ROUTES = ['team/get_info', 'team/members/list', 'team/members/list/continue', 'team/groups/list', 'team/groups/list/continue', 'team_log/get_events', 'team_log/get_events/continue'];
  const NO_ARGS = ['users/get_current_account', 'users/get_space_usage', 'team/get_info'];

  // Checks a body has only the fields a route takes.
  const only = (route, body, allowed, required = []) => {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return text400(route, 'request body: expected an object.');
    for (const key of Object.keys(body)) if (!allowed.includes(key)) return text400(route, `request body: unknown field '${key}'`);
    for (const key of required) if (body[key] === undefined) return text400(route, `request body: missing required field '${key}'`);
    return null;
  };
  const cursorOf = (route, body, kind) => {
    const bad = only(route, body, ['cursor'], ['cursor']);
    if (bad) return { bad };
    const c = decode(body.cursor);
    if (!c || c.kind !== kind) return { bad: err409('reset/..', tag('reset')) };
    return { c };
  };

  const token = (req) => {
    if (req.method !== 'POST') return { status: 405, text: 'Method not allowed' };
    const b = req.body || {};
    const basic = req.headers.authorization && req.headers.authorization.startsWith('Basic ') ? Buffer.from(req.headers.authorization.slice(6), 'base64').toString().split(':') : null;
    const [id, secret] = basic || [b.client_id, b.client_secret];
    if (id !== APP_KEY || secret !== APP_SECRET) return { status: 400, json: { error: 'invalid_client', error_description: 'Invalid client_id or client_secret' } };
    if (b.grant_type !== 'refresh_token') return { status: 400, json: { error: 'unsupported_grant_type' } };
    const kind = b.refresh_token === TEAM_REFRESH ? 'team' : b.refresh_token === USER_REFRESH ? 'user' : null;
    if (!kind) return { status: 400, json: { error: 'invalid_grant', error_description: 'refresh token is malformed' } };
    const access = `sl.recorded-${kind}-${(n += 1)}`;
    tokens.set(access, kind);
    return { json: { access_token: access, token_type: 'bearer', expires_in: 14400 } };
  };

  const rpc = (req) => {
    const route = req.path.replace(/^\/2\//, '');
    if (req.method !== 'POST') return { status: 405, text: 'Method not allowed' };
    const access = (req.headers.authorization || '').replace(/^Bearer /, '');
    const kind = tokens.get(access);
    if (!kind) return { status: 401, json: { error_summary: 'invalid_access_token/...', error: tag('invalid_access_token') } };
    if (!USER_ROUTES.includes(route) && !TEAM_ROUTES.includes(route)) return { status: 404, text: `Unknown API function: "${route}"` };
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return text400(route, `Bad HTTP "Content-Type" header: "${req.headers['content-type'] || ''}". Expecting one of "application/json".`);
    let body = req.body;
    if (typeof body === 'string') {
      if (body !== '') return text400(route, 'request body: could not decode input as JSON');
      body = null;
    }
    const selected = req.headers['dropbox-api-select-user'];
    if (TEAM_ROUTES.includes(route)) {
      if (kind !== 'team') return text400(route, 'Your API app is not a team app, so it cannot call team endpoints.');
      if (selected) return text400(route, 'The "Dropbox-API-Select-User" header is not used with team endpoints.');
    } else if (kind === 'team') {
      if (!selected) return text400(route, 'This function works on a single Dropbox account, but the access token is for a whole team. Name the member with the "Dropbox-API-Select-User" header.');
      if (selected !== MEMBER) return { status: 401, json: { error_summary: 'invalid_select_user/...', error: tag('invalid_select_user') } };
    }
    if (NO_ARGS.includes(route) && body !== null) return text400(route, 'request body: this function takes no arguments; send null.');
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { error_summary: 'too_many_requests/..', error: { reason: tag('too_many_requests'), retry_after: 1 } } };

    switch (route) {
      case 'users/get_current_account':
        return { json: { account_id: ACCOUNT, name: { given_name: 'Franz', surname: 'Ferdinand', familiar_name: 'Franz', display_name: 'Franz Ferdinand (Personal)', abbreviated_name: 'FF' }, email: 'franz@acme.example', email_verified: true, disabled: false, locale: 'en', referral_link: 'https://db.tt/ZITNuhtI', is_paired: false, account_type: tag('business'), root_info: tag('user', { root_namespace_id: '3235641', home_namespace_id: '3235641' }), country: 'US', team: { id: 'dbtid:AAFdgehTzw7WlXhZJsbGCLePe8RvQGYDr-I', name: 'Acme, Inc.', sharing_policies: {}, office_addin_policy: tag('disabled') }, team_member_id: kind === 'team' ? MEMBER : 'dbmid:AAHhy7WsR0x-u4ZCqiDl5Fz5zvuL3kmspwU', profile_photo_url: 'https://dl-web.dropbox.com/account_photo/get/recorded' } };
      case 'users/get_space_usage':
        return { json: { used: 314159265, allocation: tag('team', { used: 3141592650, allocated: 10000000000000, user_within_team_space_allocated: 0, user_within_team_space_limit_type: tag('off'), user_within_team_space_used_cached: 314159265 }) } };
      case 'files/list_folder': {
        const bad = only(route, body, ['path', 'recursive', 'include_media_info', 'include_deleted', 'include_has_explicit_shared_members', 'include_mounted_folders', 'limit', 'shared_link', 'include_property_groups', 'include_non_downloadable_files'], ['path']);
        if (bad) return bad;
        if (body.limit !== undefined && (body.limit < 1 || body.limit > 2000)) return text400(route, 'request body: limit: 2001 is greater than 2000');
        const under = String(body.path).toLowerCase();
        if (under && !folders.some((f) => f.path_lower === under)) return err409('path/not_found/..', tag('path', { path: tag('not_found') }));
        const size = body.limit || 500;
        return listFiles({ kind: 'files', under, recursive: !!body.recursive, size, off: 0 });
      }
      case 'files/list_folder/continue': {
        const { bad, c } = cursorOf(route, body, 'files');
        return bad || listFiles(c);
      }
      case 'sharing/list_shared_links': {
        const bad = only(route, body, ['path', 'cursor', 'direct_only']);
        if (bad) return bad;
        let off = 0;
        if (body.cursor) {
          const c = decode(body.cursor);
          if (!c || c.kind !== 'links') return err409('reset/..', tag('reset'));
          off = c.off;
        }
        const p = page(data.links, off, 100);
        return { json: { links: p.items, has_more: p.more, ...(p.more ? { cursor: encode({ kind: 'links', off: p.next }) } : {}) } };
      }
      case 'sharing/list_folders':
      case 'sharing/list_folders/continue': {
        let off = 0;
        if (route.endsWith('continue')) {
          const { bad, c } = cursorOf(route, body, 'shared');
          if (bad) return bad;
          off = c.off;
        } else {
          const bad = only(route, body, ['limit', 'actions']);
          if (bad) return bad;
          if (body.limit > 1000) return text400(route, 'request body: limit: greater than 1000');
        }
        // Answers 25 to a page whatever the limit: the limit is a maximum.
        const p = page(data.sharedFolders, off, 25);
        return { json: { entries: p.items, ...(p.more ? { cursor: encode({ kind: 'shared', off: p.next }) } : {}) } };
      }
      case 'file_requests/list_v2':
      case 'file_requests/list/continue': {
        let off = 0;
        let size = 1000;
        if (route.endsWith('continue')) {
          const { bad, c } = cursorOf(route, body, 'requests');
          if (bad) return bad;
          ({ off, size } = c);
        } else {
          const bad = only(route, body, ['limit']);
          if (bad) return bad;
          size = body.limit || 1000;
        }
        const p = page(data.fileRequests, off, size);
        return { json: { file_requests: p.items, cursor: encode({ kind: 'requests', off: p.next, size }), has_more: p.more } };
      }
      case 'team/get_info':
        return { json: { name: 'Acme, Inc.', team_id: 'dbtid:AAFdgehTzw7WlXhZJsbGCLePe8RvQGYDr-I', num_licensed_users: 1500, num_provisioned_users: data.members.filter((m) => m.profile.status['.tag'] !== 'removed').length, num_used_licenses: 1180, policies: { sharing: { shared_folder_member_policy: tag('team'), shared_folder_join_policy: tag('from_anyone'), shared_link_create_policy: tag('team_only') }, emm_state: tag('disabled'), office_addin: tag('disabled') } } };
      case 'team/members/list':
      case 'team/members/list/continue': {
        let off = 0;
        let size = 1000;
        let removed = false;
        if (route.endsWith('continue')) {
          const { bad, c } = cursorOf(route, body, 'members');
          if (bad) return bad;
          ({ off, size, removed } = c);
        } else {
          const bad = only(route, body, ['limit', 'include_removed']);
          if (bad) return bad;
          if (body.limit > 1000) return text400(route, 'request body: limit: greater than 1000');
          size = body.limit || 1000;
          removed = !!body.include_removed;
        }
        const list = data.members.filter((m) => removed || m.profile.status['.tag'] !== 'removed');
        const p = page(list, off, size);
        return { json: { members: p.items, cursor: encode({ kind: 'members', off: p.next, size, removed }), has_more: p.more } };
      }
      case 'team/groups/list':
      case 'team/groups/list/continue': {
        let off = 0;
        let size = 1000;
        if (route.endsWith('continue')) {
          const { bad, c } = cursorOf(route, body, 'groups');
          if (bad) return bad;
          ({ off, size } = c);
        } else {
          const bad = only(route, body, ['limit']);
          if (bad) return bad;
          size = body.limit || 1000;
        }
        const p = page(data.groups, off, size);
        return { json: { groups: p.items, cursor: encode({ kind: 'groups', off: p.next, size }), has_more: p.more } };
      }
      case 'team_log/get_events':
      case 'team_log/get_events/continue': {
        let c;
        if (route.endsWith('continue')) {
          const got = cursorOf(route, body, 'events');
          if (got.bad) return got.bad;
          ({ c } = got);
        } else {
          const bad = only(route, body, ['limit', 'account_id', 'time', 'category', 'event_type']);
          if (bad) return bad;
          const time = body.time || {};
          for (const t of [time.start_time, time.end_time]) if (t !== undefined && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(t)) return text400(route, `request body: time: '${t}' is not a valid timestamp`);
          c = { kind: 'events', off: 0, size: body.limit || 1000, from: time.start_time ? Date.parse(time.start_time) : null, to: time.end_time ? Date.parse(time.end_time) : null, empty: false, turn: 0 };
        }
        const list = data.events.filter((e) => (c.from === null || Date.parse(e.timestamp) >= c.from) && (c.to === null || Date.parse(e.timestamp) < c.to));
        // As documented, a page may hold no events while has_more is true:
        // here, once, after the first page.
        if (c.off === c.size && !c.empty) return { json: { events: [], cursor: encode({ ...c, empty: true, turn: c.turn + 1 }), has_more: true } };
        const p = page(list, c.off, c.size);
        return { json: { events: p.items, cursor: encode({ ...c, off: p.next, turn: c.turn + 1 }), has_more: p.more } };
      }
      default:
        return { status: 404, text: `Unknown API function: "${route}"` };
    }
  };

  const listFiles = (c) => {
    const under = c.under;
    const list = data.entries.filter((e) => !under || e.path_lower.startsWith(`${under}/`));
    const p = page(list, c.off, c.size);
    return { json: { entries: p.items, cursor: encode({ ...c, off: p.next }), has_more: p.more } };
  };

  const handler = (req) => (req.path === '/oauth2/token' ? token(req) : rpc(req));

  return {
    ORIGIN,
    appKey: APP_KEY,
    appSecret: APP_SECRET,
    teamRefresh: TEAM_REFRESH,
    userRefresh: USER_REFRESH,
    member: MEMBER,
    handler,
    reset: build,
    counts: () => ({ entries: data.entries.length, folders: data.entries.filter((e) => e['.tag'] === 'folder').length }),
    // 3 new files, 2 changed and 1 deleted; 1 new shared link, 1 new file
    // request, 2 new team members and 5 new activity log events.
    advance: () => {
      const now = Date.now() - 300000;
      const into = folders[9];
      for (let i = 0; i < 3; i += 1) data.entries.push(file(data.fileCount + i, into, now + i * 1000));
      data.fileCount += 3;
      for (const id of ['id:recordedFile000005', 'id:recordedFile000006']) {
        const e = data.entries.find((x) => x.id === id);
        Object.assign(e, { server_modified: ts(now + 5000), rev: `b2d20cf1ee${hex(Number(id.slice(-6)), 6)}`, size: e.size + 1, content_hash: hex(Number(id.slice(-6)) + 9999) });
      }
      data.entries = data.entries.filter((x) => x.id !== 'id:recordedFile000010');
      data.links.push(data.link(150));
      data.fileRequests.push({ id: 'oaCAVmEyrqYnkZX9955Ynew', url: 'https://www.dropbox.com/request/oaCAVmEyrqYnkZX9955Ynew', title: 'New request', created: ts(now), is_open: true, file_count: 0, destination: '/File Requests/New' });
      data.members.push(data.member(1250), data.member(1251));
      for (let i = 0; i < 5; i += 1) data.events.push(data.event(3000 + i, now + i * 1000));
    },
  };
};

module.exports = { createDropboxApi, ORIGIN };
