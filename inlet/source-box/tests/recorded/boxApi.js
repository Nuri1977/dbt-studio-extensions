'use strict';
// Recorded Box API (2.0) for the tests, written by hand in the shape of
// Box's own API reference (the OpenAPI description Box publishes in
// github.com/box/box-openapi); not captured from a real enterprise.
//
// It answers the way the API documents: the token endpoint
// (/oauth2/token, the client credentials grant with box_subject_type and
// box_subject_id), lists as { entries } with marker paging (usemarker and
// marker, next_marker) or offset paging (offset, limit, total_count),
// `fields` answering only the fields asked for (and type and id), the
// As-User header, enterprise events (stream_type=admin_logs, created_after
// and created_before, stream_position and next_stream_position, pages that
// may be shorter than the limit while more remain, and an empty page at the
// end), errors as { type: "error", status, code, message }, and one 429
// with Retry-After.

const ORIGIN = 'https://api.box.com';
const CLIENT_ID = 'recorded-box-client';
const CLIENT_SECRET = 'recorded-box-secret';
const ENTERPRISE = '1234567';
const DEVELOPER_TOKEN = 'recorded-box-developer-token';
const SERVICE = '30000001';
const AS_USER = '20000005';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
// Box writes times with the zone's offset, like 2025-01-01T00:00:00-08:00.
const boxTs = (ms) => {
  const d = new Date(ms - 8 * HOUR);
  return `${d.toISOString().slice(0, 19)}-08:00`;
};
const mini = (id, name, login) => ({ type: 'user', id, name, login });
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const dec = (m) => {
  try {
    return JSON.parse(Buffer.from(String(m), 'base64url').toString('utf8'));
  } catch (e) {
    return null;
  }
};

const createBoxApi = () => {
  let data;
  let tokens;
  let n;
  let calls;

  const user = (i) => ({
    type: 'user',
    id: String(20000000 + i),
    name: `User ${i}`,
    login: `user${i}@acme.example`,
    created_at: boxTs(T0 - 200 * 24 * HOUR + i * HOUR),
    modified_at: boxTs(T0 + i * HOUR),
    language: 'en',
    timezone: 'America/Los_Angeles',
    space_amount: 11345156112,
    space_used: 1237009912 + i,
    max_upload_size: 2147483648,
    status: i % 50 === 49 ? 'inactive' : 'active',
    job_title: i % 3 ? 'Analyst' : 'Engineer',
    phone: '6509241374',
    address: '900 Jefferson Ave, Redwood City, CA 94063',
    avatar_url: `https://www.box.com/api/avatar/large/${20000000 + i}`,
    notification_email: { email: `notify${i}@acme.example`, is_confirmed: true },
    role: i === 0 ? 'admin' : i % 100 === 1 ? 'coadmin' : 'user',
    tracking_codes: i % 10 ? [] : [{ type: 'tracking_code', name: 'department', value: 'Sales' }],
    can_see_managed_users: i < 2,
    is_sync_enabled: true,
    is_external_collab_restricted: false,
    is_exempt_from_device_limits: false,
    is_exempt_from_login_verification: false,
    enterprise: { type: 'enterprise', id: ENTERPRISE, name: 'Acme Inc.' },
    my_tags: [],
    hostname: 'https://acme.app.box.com/',
    is_platform_access_only: false,
  });

  const build = () => {
    const owner = mini(AS_USER, 'User 5', 'user5@acme.example');
    const items = new Map(); // folder id -> entries
    let k = 0;
    let fid = 100;
    const fileOf = (parent, upd) => {
      const i = k;
      k += 1;
      return {
        type: 'file',
        id: String(900000 + i),
        etag: '1',
        sequence_id: '3',
        name: `document-${i}.${i % 4 ? 'pdf' : 'docx'}`,
        sha1: (i.toString(16).padStart(8, '0').repeat(5)),
        file_version: { type: 'file_version', id: String(700000 + i), sha1: i.toString(16).padStart(8, '0').repeat(5) },
        description: i % 9 ? '' : 'Contract draft',
        size: 1024 * (i % 300 + 1),
        created_at: boxTs(T0 + i * HOUR - 3600000),
        modified_at: boxTs(upd || T0 + i * HOUR),
        content_created_at: boxTs(T0 + i * HOUR - 7200000),
        content_modified_at: boxTs(upd || T0 + i * HOUR),
        created_by: owner,
        modified_by: owner,
        owned_by: owner,
        shared_link: i % 25 === 0 ? { url: `https://acme.app.box.com/s/recorded${i}`, access: 'company', effective_access: 'company', is_password_enabled: false, download_count: 0, preview_count: 0 } : null,
        parent: { type: 'folder', id: parent.id, sequence_id: '1', etag: '1', name: parent.name },
        item_status: 'active',
        has_collaborations: false,
        is_externally_owned: false,
        extension: i % 4 ? 'pdf' : 'docx',
        tags: i % 30 ? [] : ['approved'],
        lock: i % 200 === 7 ? { type: 'lock', id: String(i), created_by: owner, created_at: boxTs(T0), is_download_prevented: false } : null,
      };
    };
    const folderOf = (parent, name, collab) => {
      fid += 1;
      const f = { type: 'folder', id: String(fid), etag: '1', sequence_id: '1', name, size: 0, created_at: boxTs(T0 - 100 * HOUR), modified_at: boxTs(T0 - 50 * HOUR + fid * 60000), content_created_at: boxTs(T0 - 100 * HOUR), content_modified_at: boxTs(T0 - 50 * HOUR), created_by: owner, modified_by: owner, owned_by: owner, shared_link: null, parent: { type: 'folder', id: parent.id, sequence_id: '0', etag: '0', name: parent.name }, item_status: 'active', has_collaborations: !!collab, is_externally_owned: false, tags: [] };
      items.set(f.id, []);
      return f;
    };
    const root = { id: '0', name: 'All Files' };
    items.set('0', []);
    for (let i = 0; i < 6; i += 1) items.get('0').push(fileOf(root));
    for (let i = 0; i < 2; i += 1) items.get('0').push({ type: 'web_link', id: String(500 + i), etag: '1', sequence_id: '0', name: `Intranet ${i}`, url: `https://intranet.acme.example/${i}`, description: 'Company intranet', parent: { type: 'folder', id: '0', name: 'All Files' }, created_at: boxTs(T0), modified_at: boxTs(T0 + i * HOUR), created_by: owner, modified_by: owner, owned_by: owner, shared_link: null, item_status: 'active' });
    const tops = [['Contracts', true], ['Marketing', true], ['Engineering', false], ['Archive', false]];
    for (const [name, collab] of tops) {
      const top = folderOf(root, name, collab);
      items.get('0').push(top);
      const count = name === 'Archive' ? 1200 : 10;
      for (let i = 0; i < count; i += 1) items.get(top.id).push(fileOf(top));
      for (const year of ['2023', '2024', '2025']) {
        const sub = folderOf(top, year, name === 'Contracts' && year === '2023');
        items.get(top.id).push(sub);
        for (let i = 0; i < 25; i += 1) items.get(sub.id).push(fileOf(sub));
      }
    }
    const folderNamed = (path) => {
      let id = '0';
      for (const part of path.split('/')) id = items.get(id).find((e) => e.type === 'folder' && e.name === part).id;
      return id;
    };
    const collab = (id, folderId, folderName, i, extra) => ({
      type: 'collaboration',
      id: String(id),
      item: { type: 'folder', id: folderId, name: folderName, etag: '1', sequence_id: '1' },
      accessible_by: i % 3 === 2 ? { type: 'group', id: String(40000 + i), name: `Group ${i}`, group_type: 'managed_group' } : { type: 'user', id: String(20000010 + i), name: `User ${10 + i}`, login: `user${10 + i}@acme.example`, is_active: true },
      invite_email: null,
      role: ['editor', 'viewer', 'co-owner'][i % 3],
      expires_at: i === 1 ? boxTs(T0 + 365 * 24 * HOUR) : null,
      is_access_only: false,
      status: 'accepted',
      acknowledged_at: boxTs(T0 + i * HOUR),
      created_by: owner,
      created_at: boxTs(T0 + i * HOUR),
      modified_at: boxTs(T0 + i * HOUR),
      ...(extra || {}),
    });
    const contracts = folderNamed('Contracts');
    const marketing = folderNamed('Marketing');
    const c2023 = folderNamed('Contracts/2023');
    const groupSize = (g) => (g === 24 ? 1050 : (g % 5) * 10 + 3);
    data = {
      users: Array.from({ length: 1200 }, (_, i) => user(i)),
      groups: Array.from({ length: 25 }, (_, g) => ({ type: 'group', id: String(40000 + g), name: `Group ${g}`, group_type: 'managed_group', description: g % 2 ? 'Support team' : '', provenance: g % 4 ? null : 'Active Directory', external_sync_identifier: g % 4 ? null : `AD-${g}`, invitability_level: 'admins_only', member_viewability_level: 'admins_only', created_at: boxTs(T0 - 30 * 24 * HOUR), modified_at: boxTs(T0 + g * HOUR), permissions: { can_invite_as_collaborator: true } })),
      memberships: new Map(Array.from({ length: 25 }, (_, g) => [String(40000 + g), Array.from({ length: groupSize(g) }, (_, m) => ({ type: 'group_membership', id: String(g * 10000 + m + 1), user: mini(String(20000000 + ((g * 37 + m) % 1200)), `User ${(g * 37 + m) % 1200}`, `user${(g * 37 + m) % 1200}@acme.example`), group: { type: 'group', id: String(40000 + g), name: `Group ${g}`, group_type: 'managed_group' }, role: m === 0 ? 'admin' : 'member', created_at: boxTs(T0 + m * 60000), modified_at: boxTs(T0 + m * 60000) }))])),
      items,
      collaborations: new Map([
        [contracts, [collab(800001, contracts, 'Contracts', 0), collab(800002, contracts, 'Contracts', 1), collab(800003, contracts, 'Contracts', 2)]],
        [marketing, [collab(800004, marketing, 'Marketing', 3), collab(800005, marketing, 'Marketing', 4, { accessible_by: null, invite_email: 'outside@partner.example', status: 'pending', acknowledged_at: null })]],
        [c2023, [collab(800006, c2023, '2023', 5)]],
      ]),
      trash: Array.from({ length: 20 }, (_, i) => ({ type: i % 5 ? 'file' : 'folder', id: String(600000 + i), name: `old-${i}`, parent: { type: 'folder', id: '0', name: 'All Files' }, size: 100 * i, sha1: i % 5 ? 'a'.repeat(40) : undefined, description: '', item_status: 'trashed', created_at: boxTs(T0), modified_at: boxTs(T0 + i * HOUR), trashed_at: boxTs(T0 + (i + 1) * HOUR), purged_at: boxTs(T0 + (i + 31) * 24 * HOUR), owned_by: owner })),
      events: Array.from({ length: 1400 }, (_, i) => event(i)),
      webhooks: Array.from({ length: 3 }, (_, i) => ({ id: String(1100 + i), type: 'webhook', target: { id: i ? String(900000 + i) : contracts, type: i ? 'file' : 'folder' } })),
      retention: Array.from({ length: 4 }, (_, i) => ({ id: String(1200 + i), type: 'retention_policy', policy_name: `Keep ${i + 1} years`, policy_type: i === 3 ? 'indefinite' : 'finite', retention_length: i === 3 ? 'indefinite' : String(365 * (i + 1)), retention_type: i % 2 ? 'non_modifiable' : 'modifiable', disposition_action: i === 3 ? 'remove_retention' : 'permanently_delete', status: 'active', description: 'Policy to retain all reports', can_owner_extend_retention: false, are_owners_notified: true, custom_notification_recipients: [], assignment_counts: { enterprise: i === 0 ? 1 : 0, folder: i, metadata_template: 0 }, created_by: mini('20000000', 'User 0', 'user0@acme.example'), created_at: boxTs(T0), modified_at: boxTs(T0 + i * HOUR) })),
      templates: Array.from({ length: 5 }, (_, i) => ({ id: `58063d82-4128-7b43-bba9-92f706befcd${i}`, type: 'metadata_template', scope: `enterprise_${ENTERPRISE}`, templateKey: `contract${i}`, displayName: `Contract ${i}`, hidden: i === 4, copyInstanceOnItemCopy: true, fields: [{ id: 'a', type: 'string', key: 'customer', displayName: 'Customer', hidden: false }, { id: 'b', type: 'date', key: 'signed', displayName: 'Signed', hidden: false }] })),
      fileOf,
      folderNamed,
      collab,
      count: () => k,
    };
    tokens = new Map([[DEVELOPER_TOKEN, { user: '20000123', admin: false }]]);
    n = 0;
    calls = 0;
  };

  function event(i, at) {
    const u = i % 1200;
    return {
      type: 'event',
      event_id: `f82c3ba03e41f7e8a7608363cc6c0390183c3f8${String(i).padStart(5, '0')}`,
      created_at: boxTs(at || T0 + i * 30 * 60000),
      recorded_at: boxTs((at || T0 + i * 30 * 60000) + 2000),
      created_by: mini(String(20000000 + u), `User ${u}`, `user${u}@acme.example`),
      event_type: ['LOGIN', 'UPLOAD', 'DOWNLOAD', 'COLLABORATION_INVITE'][i % 4],
      session_id: null,
      source: i % 4 === 0 ? mini(String(20000000 + u), `User ${u}`, `user${u}@acme.example`) : { item_type: 'file', item_id: String(900000 + (i % 1536)), item_name: `document-${i % 1536}.pdf`, parent: { type: 'folder', name: 'All Files', id: '0' }, owned_by: mini(AS_USER, 'User 5', 'user5@acme.example') },
      additional_details: i % 4 === 3 ? { role: 'editor' } : null,
    };
  }

  build();

  const err = (status, code, message) => ({ status, json: { type: 'error', status, code, message, request_id: `rq${status}` } });
  // Only the fields asked for, and type and id, as Box answers with `fields`.
  const pick = (entry, fields) => {
    if (!fields) return entry;
    const want = new Set(['type', 'id', ...String(fields).split(',')]);
    return Object.fromEntries(Object.entries(entry).filter(([key]) => want.has(key)));
  };
  const markerPage = (req, list, fields) => {
    const limit = Number(req.query.get('limit') || 100);
    if (limit > 1000) return err(400, 'bad_request', 'Invalid value for limit: maximum is 1000');
    const m = req.query.get('marker');
    const off = m ? (dec(m) || {}).off : 0;
    if (off === undefined || off === null) return err(400, 'invalid_parameter', 'Invalid marker');
    const entries = list.slice(off, off + limit).map((e) => pick(e, fields));
    return { json: { limit, next_marker: off + limit < list.length ? enc({ off: off + limit }) : null, prev_marker: null, entries } };
  };
  const offsetPage = (req, list, fields) => {
    const limit = Number(req.query.get('limit') || 100);
    const offset = Number(req.query.get('offset') || 0);
    if (limit > 1000) return err(400, 'bad_request', 'Invalid value for limit: maximum is 1000');
    return { json: { total_count: list.length, limit, offset, order: [{ by: 'type', direction: 'ASC' }], entries: list.slice(offset, offset + limit).map((e) => pick(e, fields)) } };
  };

  const token = (req) => {
    if (req.method !== 'POST') return { status: 405, json: { error: 'invalid_request' } };
    const b = req.body || {};
    if (b.grant_type !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'Grant type is not supported' } };
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 400, json: { error: 'invalid_client', error_description: 'The client credentials are invalid' } };
    if (b.box_subject_type === 'enterprise' && b.box_subject_id === ENTERPRISE) {
      const access = `recorded-box-access-${(n += 1)}`;
      tokens.set(access, { user: SERVICE, admin: true, service: true });
      return { json: { access_token: access, expires_in: 4169, token_type: 'bearer', restricted_to: [] } };
    }
    if (b.box_subject_type === 'user' && data.users.some((u) => u.id === b.box_subject_id)) {
      const access = `recorded-box-access-${(n += 1)}`;
      const u = data.users.find((x) => x.id === b.box_subject_id);
      tokens.set(access, { user: u.id, admin: u.role !== 'user' });
      return { json: { access_token: access, expires_in: 4169, token_type: 'bearer', restricted_to: [] } };
    }
    return { status: 400, json: { error: 'invalid_grant', error_description: 'Grant credentials are invalid' } };
  };

  const api = (req) => {
    const who = tokens.get((req.headers.authorization || '').replace(/^Bearer /, ''));
    if (!who) return { status: 401, headers: { 'www-authenticate': 'Bearer realm="Service", error="invalid_token", error_description="The access token provided is invalid."' }, text: '' };
    const asUser = req.headers['as-user'];
    if (asUser) {
      if (!who.admin) return err(403, 'access_denied_insufficient_permissions', 'Access denied - insufficient permission');
      if (!data.users.some((u) => u.id === asUser)) return err(400, 'invalid_parameter', 'Invalid value for As-User header');
    }
    const actor = asUser || who.user;
    const path = req.path.replace(/^\/2\.0/, '');
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { type: 'error', status: 429, code: 'rate_limit_exceeded', message: 'Request rate limit exceeded, please try again later' } };
    const admin = () => (who.admin ? null : err(403, 'access_denied_insufficient_permissions', 'Access denied - insufficient permission'));
    const fields = req.query.get('fields');
    if (path === '/users/me') {
      const me = who.service ? { type: 'user', id: SERVICE, name: 'Rosetta Inlet', login: `AutomationUser_1234_recorded@boxdevedition.com`, role: 'admin', enterprise: { type: 'enterprise', id: ENTERPRISE, name: 'Acme Inc.' } } : data.users.find((u) => u.id === actor) || { type: 'user', id: actor, name: 'Developer', login: 'dev@acme.example', role: 'user', enterprise: { type: 'enterprise', id: ENTERPRISE, name: 'Acme Inc.' } };
      return { json: pick(me, fields) };
    }
    if (path === '/users') {
      if (admin()) return admin();
      if (req.query.get('usemarker') !== 'true') return err(400, 'bad_request', 'this test API only answers marker paging for users');
      return markerPage(req, data.users, fields);
    }
    if (path === '/groups') return admin() || offsetPage(req, data.groups, fields);
    let m = /^\/groups\/(\d+)\/memberships$/.exec(path);
    if (m) {
      const list = data.memberships.get(m[1]);
      return list ? admin() || offsetPage(req, list, fields) : err(404, 'not_found', 'Not Found');
    }
    m = /^\/folders\/(\d+)\/items$/.exec(path);
    if (m) {
      // Only User 5 has content here; the service account's All Files is empty.
      if (actor !== AS_USER) return m[1] === '0' ? markerPage(req, [], fields) : err(404, 'not_found', 'Not Found');
      const list = data.items.get(m[1]);
      if (!list) return err(404, 'not_found', 'Not Found');
      if (req.query.get('usemarker') !== 'true') return err(400, 'bad_request', 'this test API only answers marker paging for folder items');
      return markerPage(req, list, fields);
    }
    m = /^\/folders\/(\d+)\/collaborations$/.exec(path);
    if (m) {
      if (actor !== AS_USER) return err(404, 'not_found', 'Not Found');
      return markerPage(req, data.collaborations.get(m[1]) || [], fields);
    }
    if (path === '/folders/trash/items') return markerPage(req, actor === AS_USER ? data.trash : [], fields);
    if (path === '/events') {
      if (req.query.get('stream_type') !== 'admin_logs') return err(400, 'bad_request', 'this test API only answers admin_logs');
      if (admin()) return admin();
      const limit = Number(req.query.get('limit') || 100);
      if (limit > 500) return err(400, 'bad_request', 'Invalid value for limit: maximum is 500');
      const bound = (name) => {
        const v = req.query.get(name);
        if (v === null) return { t: null };
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/.test(v)) return { bad: err(400, 'bad_request', `Invalid value for ${name}`) };
        return { t: Date.parse(v) };
      };
      const after = bound('created_after');
      const before = bound('created_before');
      if (after.bad || before.bad) return after.bad || before.bad;
      const list = data.events.filter((e) => (after.t === null || Date.parse(e.created_at) >= after.t) && (before.t === null || Date.parse(e.created_at) <= before.t));
      const pos = Number(req.query.get('stream_position') || 0);
      // Box may answer fewer events than the limit while more remain: here
      // the second page holds 20 fewer.
      const size = pos === limit ? limit - 20 : limit;
      const entries = list.slice(pos, pos + size);
      return { json: { chunk_size: entries.length, next_stream_position: String(pos + entries.length), entries } };
    }
    if (path === '/webhooks') return markerPage(req, data.webhooks, fields);
    if (path === '/retention_policies') return admin() || markerPage(req, data.retention, fields);
    if (path === '/metadata_templates/enterprise') return admin() || markerPage(req, data.templates, fields);
    return err(404, 'not_found', 'Not Found');
  };

  const handler = (req) => (req.path === '/oauth2/token' ? token(req) : api(req));

  return {
    ORIGIN,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    enterprise: ENTERPRISE,
    developerToken: DEVELOPER_TOKEN,
    asUser: AS_USER,
    handler,
    reset: build,
    totals: () => ({ items: [...data.items.values()].reduce((a, l) => a + l.length, 0), memberships: [...data.memberships.values()].reduce((a, l) => a + l.length, 0) }),
    // 2 new files in Engineering/2024 (whose folder changes too), 1 changed
    // file, 1 new user, 1 new collaboration and 4 new events.
    advance: () => {
      const now = Date.now() - 300000;
      const folderId = data.folderNamed('Engineering/2024');
      const parent = data.items.get(data.folderNamed('Engineering')).find((e) => e.id === folderId);
      for (let i = 0; i < 2; i += 1) data.items.get(folderId).push(data.fileOf(parent, now + i * 1000));
      parent.modified_at = boxTs(now + 1000);
      const changed = data.items.get('0').find((e) => e.id === '900003');
      Object.assign(changed, { modified_at: boxTs(now + 5000), content_modified_at: boxTs(now + 5000), size: changed.size + 10, sequence_id: '4', etag: '2' });
      data.users.push(user(1200));
      const marketing = data.folderNamed('Marketing');
      data.collaborations.get(marketing).push(data.collab(800007, marketing, 'Marketing', 6));
      for (let i = 0; i < 4; i += 1) data.events.push(event(1400 + i, now + i * 1000));
    },
  };
};

module.exports = { createBoxApi, ORIGIN };
