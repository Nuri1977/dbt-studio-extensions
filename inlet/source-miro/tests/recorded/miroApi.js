'use strict';
// Recorded Miro REST API (v2) for the tests, written by hand in the shape of
// Miro's own API reference (developers.miro.com, and the OpenAPI
// specification Miro publishes in github.com/miroapp/api-clients); NOT
// captured from a real team.
//
// https://api.miro.com, signed in with "Authorization: Bearer <token>".
// POST /v1/oauth/token (grant_type=refresh_token, refresh_token, client_id
// and client_secret, as a form) answers a new access token (one hour) and a
// NEW refresh token; the one used stops working. GET /v1/oauth-token
// describes the token (user, team, organization, scopes). Lists answer
// { data, total, size, offset, limit, links } paged with limit and offset
// (boards, board members, tags; limit at most 50), or { data, size, limit,
// cursor, links } paged with an opaque cursor that is there only while more
// follow (board items, connectors; limit 10 to 50; the organization's
// members, teams and team members, and the audit logs, limit at most 100).
// /v2/boards filters by team_id. Board items filter by type. Audit logs need
// createdAfter and createdBefore (ISO times with milliseconds and Z), within
// the last 90 days, and sort with sorting (ASC by default). Errors as
// { status, code, message, type: "error" }; one 429 on the way with Miro's
// X-RateLimit-* headers.

const ORIGIN = 'https://api.miro.com';
const TEAM = '3458764517517819000';
const ORG = '3458764517517818000';
const CLIENT_ID = '3458764517517820000';
const CLIENT_SECRET = 'recorded-miro-secret';
const FIRST_REFRESH = 'recorded-miro-refresh-0';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const MINUTE = 60 * 1000;
const T0 = Date.parse('2025-01-01T00:00:00Z');

const ts = (t) => new Date(t).toISOString();
const pad = (k, n) => String(k).padStart(n, '0');
const fail = (status, code, message, headers) => ({ status, headers, json: { status, code, message, type: 'error' } });
const boardId = (k) => `uXjVO${pad(k, 6)}=`;
const userId = (k) => `3458764517${pad(k, 9)}`;
const itemId = (b, k) => `3458764${pad(b, 4)}${pad(k, 8)}`;
const TYPES = ['frame', 'sticky_note', 'shape', 'text', 'card', 'image', 'sticky_note', 'connector_free', 'document', 'embed'];
const COUNTS = { boards: 55, orgMembers: 230, teams: 3, auditLogs: 450 };

const createMiroApi = () => {
  let data;
  let calls = 0;
  let accessN = 0;
  let refreshN = 0;
  const access = new Set();
  const refresh = new Set([FIRST_REFRESH]);
  const NOW = Date.now();

  const actor = (k) => ({ id: userId(k), type: 'user' });
  const board = (k, at) => ({
    id: boardId(k),
    type: 'board',
    name: `Board ${k}`,
    description: k % 3 ? `Workshop board ${k}` : '',
    links: { related: `${ORIGIN}/v2/boards/${boardId(k)}/members?limit=20&offset=0`, self: `${ORIGIN}/v2/boards/${boardId(k)}` },
    createdAt: ts(at - 30 * DAY),
    createdBy: { id: userId(k % 20), name: `User ${k % 20}`, type: 'user' },
    currentUserMembership: { id: userId(0), name: 'User 0', role: k % 4 ? 'editor' : 'owner', type: 'board_member' },
    modifiedAt: ts(at),
    modifiedBy: { id: userId((k + 1) % 20), name: `User ${(k + 1) % 20}`, type: 'user' },
    lastOpenedAt: ts(at + HOUR),
    lastOpenedBy: { id: userId(0), name: 'User 0', type: 'user' },
    owner: { id: userId(k % 20), name: `User ${k % 20}`, type: 'user' },
    picture: { id: 3458764000 + k, imageURL: `https://miro.example/pic/${k}.png`, originalUrl: `https://miro.example/pic/${k}`, type: 'picture' },
    policy: {
      permissionsPolicy: { collaborationToolsStartAccess: 'all_editors', copyAccess: 'team_editors', sharingAccess: 'team_members_with_editing_rights' },
      sharingPolicy: { access: k % 5 === 0 ? 'view' : 'private', inviteToAccountAndBoardLinkAccess: 'no_access', organizationAccess: 'private', teamAccess: k % 2 ? 'edit' : 'view' },
    },
    team: { id: TEAM, name: 'Product team', type: 'team' },
    project: k % 6 === 0 ? { id: '3458764517517890000' } : undefined,
    viewLink: `https://miro.com/app/board/${boardId(k)}`,
  });

  const item = (b, k, at) => {
    const type = TYPES[k % TYPES.length] === 'connector_free' ? 'sticky_note' : TYPES[k % TYPES.length];
    const dataOf = {
      frame: { format: 'custom', title: `Frame ${k}`, type: 'freeform', showContent: true },
      sticky_note: { content: `<p>Idea ${k}</p>`, shape: 'square' },
      shape: { content: `<p>Step ${k}</p>`, shape: 'rectangle' },
      text: { content: `<p>Note ${k}</p>` },
      card: { title: `Task ${k}`, description: `Details ${k}`, dueDate: '2025-09-01T00:00:00Z', assigneeId: userId(k % 20) },
      image: { title: `Picture ${k}`, imageUrl: `https://miro.example/img/${b}/${k}` },
      document: { title: `Brief ${k}.pdf`, documentUrl: `https://miro.example/doc/${b}/${k}` },
      embed: { url: 'https://www.example.com/video', title: 'Video', mode: 'inline', providerName: 'Example', html: '<iframe></iframe>' },
    }[type];
    return {
      id: itemId(b, k),
      type,
      data: dataOf,
      style: type === 'frame' ? { fillColor: '#ffffffff' } : { fillColor: 'light_yellow' },
      position: { x: k * 120.5, y: (k % 7) * 80, origin: 'center', relativeTo: k % TYPES.length === 0 || k < 2 ? 'canvas_center' : 'parent_top_left' },
      geometry: { width: type === 'frame' ? 1920 : 199.0, height: type === 'frame' ? 1080 : 228.0, rotation: 0 },
      ...(k % TYPES.length !== 0 && k >= 2 ? { parent: { id: itemId(b, k - (k % TYPES.length)), links: {} } } : {}),
      createdAt: ts(at - DAY),
      createdBy: actor(k % 20),
      modifiedAt: ts(at),
      modifiedBy: actor((k + 3) % 20),
      links: { self: `${ORIGIN}/v2/boards/${boardId(b)}/items/${itemId(b, k)}` },
    };
  };

  const auditLog = (k, at) => ({
    id: `${pad(k, 8)}-aaaa-4bbb-8ccc-${pad(k, 12)}`,
    context: { ip: `203.0.113.${k % 250}`, team: { id: TEAM, name: 'Product team' }, organization: { id: ORG, name: 'Rosetta Test' } },
    object: { id: boardId(k % COUNTS.boards), name: `Board ${k % COUNTS.boards}` },
    createdAt: ts(at),
    details: { boardId: boardId(k % COUNTS.boards) },
    createdBy: { type: k % 20 === 0 ? 'application' : 'user', id: userId(k % 20), name: `User ${k % 20}`, email: `user${k % 20}@example.com` },
    event: ['board_opened', 'board_shared', 'sign_in_succeeded', 'board_content_exported'][k % 4],
    category: ['boards', 'boards', 'authentication', 'boards'][k % 4],
  });

  const build = () => {
    const boards = Array.from({ length: COUNTS.boards }, (_, k) => board(k, T0 + k * DAY));
    const items = {};
    const members = {};
    const tags = {};
    const connectors = {};
    boards.forEach((b, k) => {
      items[b.id] = Array.from({ length: (k % 5) * 12 + 3 }, (_, j) => item(k, j, T0 + k * DAY + j * MINUTE));
      members[b.id] = Array.from({ length: (k % 3) + 1 }, (_, j) => ({ id: userId((k + j) % 20), name: `User ${(k + j) % 20}`, role: j === 0 ? 'owner' : 'editor', type: 'board_member' }));
      tags[b.id] = Array.from({ length: k % 3 }, (_, j) => ({ id: `3458764${pad(k, 4)}9${pad(j, 7)}`, title: ['Urgent', 'Idea', 'Done'][j], fillColor: ['red', 'yellow', 'green'][j], type: 'tag' }));
      connectors[b.id] = Array.from({ length: k % 4 }, (_, j) => ({
        id: `3458764${pad(k, 4)}8${pad(j, 7)}`,
        type: 'connector',
        shape: ['curved', 'straight', 'elbowed'][j % 3],
        startItem: { id: items[b.id][0].id, links: {} },
        endItem: { id: items[b.id][items[b.id].length - 1].id, links: {} },
        captions: j % 2 ? [{ content: '<p>then</p>', position: '50%', textAlignVertical: 'middle' }] : [],
        style: { strokeColor: '#1a1a1a', strokeWidth: '2.0', startStrokeCap: 'none', endStrokeCap: 'stealth' },
        isSupported: true,
        createdAt: ts(T0 + k * DAY), createdBy: actor(k % 20), modifiedAt: ts(T0 + k * DAY + HOUR), modifiedBy: actor(k % 20),
        links: { self: `${ORIGIN}/v2/boards/${b.id}/connectors/x` },
      }));
    });
    const orgMembers = Array.from({ length: COUNTS.orgMembers }, (_, k) => ({
      id: userId(k), active: k % 25 !== 0, email: `user${k}@example.com`, lastActivityAt: ts(NOW - (k % 30) * DAY), license: k % 10 === 0 ? 'free' : 'full', licenseAssignedAt: ts(T0 - 100 * DAY), role: k === 0 ? 'organization_internal_admin' : k > 220 ? 'organization_external_user' : 'organization_internal_user', type: 'organization-member', adminRoles: k === 0 ? [{ type: 'prebuilt', name: 'Company Admin' }] : [],
    }));
    const teams = Array.from({ length: COUNTS.teams }, (_, k) => ({ id: k === 0 ? TEAM : `34587645175178${pad(k, 5)}`, name: ['Product team', 'Design team', 'Sales team'][k], type: 'team', picture: { id: 1, imageURL: 'https://miro.example/t.png', originalUrl: 'https://miro.example/t', type: 'picture' } }));
    const teamMembers = {};
    teams.forEach((t, k) => {
      teamMembers[t.id] = orgMembers.filter((m, i) => i % (k + 1) === 0).map((m, i) => ({ id: m.id, role: i === 0 ? 'admin' : m.role === 'organization_external_user' ? 'non_team' : 'member', createdAt: ts(T0 - 50 * DAY), createdBy: userId(0), modifiedAt: ts(T0 - 10 * DAY + i * MINUTE), modifiedBy: userId(0), teamId: t.id, type: 'team-member' }));
    });
    // Audit logs: one every 6 hours back from 30 minutes ago; the oldest 94
    // are more than 89 days old.
    const auditLogs = Array.from({ length: COUNTS.auditLogs }, (_, k) => auditLog(k, NOW - 30 * MINUTE - (COUNTS.auditLogs - 1 - k) * 6 * HOUR));
    data = { boards, items, members, tags, connectors, orgMembers, teams, teamMembers, auditLogs };
  };
  build();

  const offsetPage = (req, rows) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 20;
    if (!(limit >= 1 && limit <= 50)) return fail(400, 'invalidParameters', 'limit must be between 1 and 50');
    const offset = Number(req.query.get('offset') || 0);
    const slice = rows.slice(offset, offset + limit);
    const link = (o) => `${ORIGIN}${req.path}?limit=${limit}&offset=${o}`;
    return { json: { data: slice, total: rows.length, size: slice.length, offset, limit, links: { self: link(offset), first: link(0), ...(offset + limit < rows.length ? { next: link(offset + limit) } : {}) }, type: 'list' } };
  };
  const cursorPage = (req, rows, { min = 1, max = 50, def = 10 } = {}) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : def;
    if (!(limit >= min && limit <= max)) return fail(400, 'invalidParameters', `limit must be between ${min} and ${max}`);
    const cursor = req.query.get('cursor');
    const offset = cursor ? Number(Buffer.from(cursor, 'base64url').toString().replace(/^c/, '')) : 0;
    if (Number.isNaN(offset)) return fail(400, 'invalidParameters', 'Invalid cursor');
    const slice = rows.slice(offset, offset + limit);
    const more = offset + limit < rows.length;
    return { json: { data: slice, total: rows.length, size: slice.length, limit, ...(more ? { cursor: Buffer.from(`c${offset + limit}`).toString('base64url') } : {}), links: { self: `${ORIGIN}${req.path}` }, type: 'cursor-list' } };
  };

  const handler = (req) => {
    if (req.path === '/v1/oauth/token') {
      if (req.method !== 'POST') return fail(405, 'methodNotAllowed', 'Method not allowed');
      const b = req.body || {};
      if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { status: 401, error: 'invalid_client', message: 'Client authentication failed', type: 'error' } };
      if (b.grant_type !== 'refresh_token' || !refresh.has(b.refresh_token)) return { status: 400, json: { status: 400, error: 'invalid_grant', message: 'Refresh token is invalid or expired', type: 'error' } };
      refresh.delete(b.refresh_token);
      refreshN += 1;
      accessN += 1;
      const next = `recorded-miro-refresh-${refreshN}`;
      refresh.add(next);
      const token = `recorded-miro-access-${accessN}`;
      access.add(token);
      return { json: { token_type: 'bearer', user_id: userId(0), team_id: TEAM, access_token: token, refresh_token: next, scope: 'boards:read organizations:read organizations:teams:read auditlogs:read', expires_in: 3599 } };
    }
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!access.has(token) && token !== 'recorded-miro-static-token') return fail(401, 'tokenNotProvided', 'Authorization failed: the access token is not valid');
    calls += 1;
    if (calls === 7) return fail(429, 'tooManyRequests', 'Too many requests', { 'x-ratelimit-limit': '100000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 1) });
    if (req.method !== 'GET') return fail(405, 'methodNotAllowed', 'Method not allowed');
    const p = req.path;
    if (p === '/v1/oauth-token') return { json: { type: 'oauth_token', organization: { type: 'organization', name: 'Rosetta Test', id: ORG }, team: { type: 'team', name: 'Product team', id: TEAM }, createdBy: { type: 'user', name: 'User 0', id: userId(0) }, user: { type: 'user', name: 'User 0', id: userId(0) }, scopes: ['boards:read', 'organizations:read', 'organizations:teams:read', 'auditlogs:read'] } };
    if (p === '/v2/boards') {
      const team = req.query.get('team_id');
      if (team && team !== TEAM) return offsetPage(req, []);
      return offsetPage(req, data.boards.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    }
    let m = /^\/v2\/boards\/([^/]+)\/(members|items|tags|connectors)$/.exec(p);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (!data.items[id]) return fail(404, 'notFound', `Board ${id} not found`);
      if (m[2] === 'members') return offsetPage(req, data.members[id]);
      if (m[2] === 'tags') return offsetPage(req, data.tags[id]);
      if (m[2] === 'connectors') return cursorPage(req, data.connectors[id], { min: 10 });
      const type = req.query.get('type');
      return cursorPage(req, type ? data.items[id].filter((x) => x.type === type) : data.items[id], { min: 10 });
    }
    m = /^\/v2\/orgs\/([^/]+)\/(members|teams)$/.exec(p);
    if (m) {
      if (m[1] !== ORG) return fail(404, 'notFound', 'Organization not found');
      return cursorPage(req, m[2] === 'members' ? data.orgMembers : data.teams, { max: 100, def: 100 });
    }
    m = /^\/v2\/orgs\/([^/]+)\/teams\/([^/]+)\/members$/.exec(p);
    if (m) {
      if (m[1] !== ORG || !data.teamMembers[m[2]]) return fail(404, 'notFound', 'Team not found');
      return cursorPage(req, data.teamMembers[m[2]], { max: 100, def: 100 });
    }
    if (p === '/v2/audit/logs') {
      const after = req.query.get('createdAfter');
      const before = req.query.get('createdBefore');
      const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
      if (!after || !before || !iso.test(after) || !iso.test(before)) return fail(400, 'invalidParameters', 'createdAfter and createdBefore are required, as UTC times with milliseconds');
      if (Date.parse(after) < Date.now() - 90 * DAY) return fail(400, 'invalidParameters', 'createdAfter must be within the last 90 days');
      let rows = data.auditLogs.filter((e) => e.createdAt >= after && e.createdAt < before);
      if (req.query.get('sorting') === 'DESC') rows = rows.slice().reverse();
      return cursorPage(req, rows, { max: 100, def: 100 });
    }
    return fail(404, 'notFound', `Not found: ${p}`);
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: FIRST_REFRESH,
    team: TEAM,
    org: ORG,
    handler,
    data: () => data,
    validRefreshTokens: () => [...refresh],
    // A new board with four items; two new items and one changed on board 1;
    // a tag on board 0; a new organization member; five new audit logs.
    advance: () => {
      const now = Date.now();
      const k = data.boards.length;
      const nb = board(k, now - HOUR);
      data.boards.push(nb);
      data.items[nb.id] = Array.from({ length: 4 }, (_, j) => item(k, j, now - HOUR + j * MINUTE));
      data.members[nb.id] = [{ id: userId(0), name: 'User 0', role: 'owner', type: 'board_member' }];
      data.tags[nb.id] = [];
      data.connectors[nb.id] = [];
      const b1 = boardId(1);
      const n1 = data.items[b1].length;
      data.items[b1].push(item(1, n1, now - 20 * MINUTE), item(1, n1 + 1, now - 10 * MINUTE));
      Object.assign(data.items[b1][1], { data: { content: '<p>Idea 1 (edited)</p>', shape: 'square' }, modifiedAt: ts(now - 5 * MINUTE) });
      data.tags[boardId(0)].push({ id: '3458764000090000001', title: 'Review', fillColor: 'blue', type: 'tag' });
      data.orgMembers.push({ ...data.orgMembers[1], id: userId(COUNTS.orgMembers), email: `user${COUNTS.orgMembers}@example.com`, lastActivityAt: ts(now) });
      for (let j = 0; j < 5; j += 1) data.auditLogs.push(auditLog(COUNTS.auditLogs + j, now - (5 - j) * MINUTE));
    },
  };
};

module.exports = { createMiroApi, ORIGIN, TEAM, ORG, COUNTS };
