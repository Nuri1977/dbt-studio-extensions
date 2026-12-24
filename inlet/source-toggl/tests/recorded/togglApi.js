'use strict';
// Recorded Toggl Track API for the tests, written by hand in the shape of
// Toggl's own documentation (engineering.toggl.com: the Track API v9 and the
// Reports API v3); NOT captured from a real account. Every name, address and
// number in it is made up.
//
// https://api.track.toggl.com, signed in with HTTP basic auth: the API token
// as the user name and the text "api_token" as the password. Track API v9
// lists are plain JSON arrays ("The result is an array composed of ...
// objects"), except /workspaces/{id}/tasks, which answers { data, page,
// per_page, sort_field, sort_order, total_count }. Projects page with page
// and per_page (at most 200) and take since (a UNIX time: projects created,
// changed or deleted since then, deleted ones included) and active (true,
// false or both). Clients take status (active, archived or both; active
// when left out). Tags page with page and per_page. Tasks take since,
// active (both for done ones too), page and per_page (Toggl documents no
// maximum; this recorded API caps it at 100, to check that the connector
// follows the per_page it is answered). The Reports API's detailed report
// (POST /reports/api/v3/workspace/{id}/search/time_entries) takes a JSON
// body with start_date and end_date (days, inclusive, start before end;
// matched on each entry's start), page_size (50 by default) and
// first_row_number; while more rows follow, the answer has X-Next-ID and
// X-Next-Row-Number headers. Each row has the user, project, task,
// description, tags and amounts of its entries, and the entries themselves
// in time_entries ({ id, seconds, start, stop, at, at_tz }). Times are RFC
// 3339. A wrong token gets 403 with a plain text body; one request on the
// way gets 429.

const ORIGIN = 'https://api.track.toggl.com';
const TOKEN = 'recorded-toggl-api-token';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const MINUTE = 60 * 1000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const ORG = 500001;
const WS = [1000001, 1000002, 1000003];

const ts = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
// A time as RFC 3339 in a zone `offset` hours from UTC, like Toggl's reports.
const zoned = (t, offset) => {
  if (!offset) return new Date(t).toISOString().replace('.000Z', '+00:00');
  const local = new Date(t + offset * HOUR).toISOString().slice(0, 19);
  return `${local}${offset > 0 ? '+' : '-'}${String(Math.abs(offset)).padStart(2, '0')}:00`;
};
const text = (status, body) => ({ status, text: body });

const createTogglApi = () => {
  let data;
  let calls = 0;
  // Time entries are laid out back from midnight (UTC) of the day this
  // module was loaded, so the counts do not depend on the time of day.
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;

  const userOf = (wid, k) => ({ id: 7000000 + (wid === WS[0] ? k : 100 + k), email: `member${wid === WS[0] ? k : 100 + k}@example.com`, fullname: `Member ${wid === WS[0] ? k : 100 + k}` });

  const project = (wid, k, at, extra = {}) => ({
    id: (wid === WS[0] ? 200000000 : 210000000) + k,
    workspace_id: wid,
    wid,
    client_id: k % 4 ? (wid === WS[0] ? 300000 : 310000) + (k % 40) : null,
    cid: null,
    name: `Project ${k}`,
    is_private: k % 5 === 0,
    active: k % 9 !== 0,
    at: ts(at),
    created_at: ts(at - 30 * DAY),
    server_deleted_at: null,
    color: '#06aaf5',
    billable: k % 2 === 0,
    template: false,
    auto_estimates: null,
    estimated_hours: k % 3 ? null : 10,
    estimated_seconds: k % 3 ? null : 36000,
    rate: k % 2 ? null : 85.5,
    rate_last_updated: null,
    currency: k % 2 ? null : 'EUR',
    recurring: false,
    recurring_parameters: null,
    fixed_fee: null,
    actual_hours: k % 7,
    actual_seconds: (k % 7) * 3600,
    start_date: ts(at - 30 * DAY).slice(0, 10),
    end_date: k % 6 === 0 ? ts(at + 60 * DAY).slice(0, 10) : null,
    status: k % 9 === 0 ? 'archived' : 'active',
    pinned: k === 1,
    can_track_time: true,
    permissions: null,
    ...extra,
  });

  const task = (wid, k, at, extra = {}) => ({
    id: 400000000 + k,
    name: `Task ${k}`,
    workspace_id: wid,
    project_id: 200000000 + (k % 445) + 1,
    user_id: k % 3 ? 7000000 + (k % 12) : null,
    active: k % 26 !== 0,
    at: ts(at),
    estimated_seconds: k % 2 ? 7200 : null,
    tracked_seconds: (k % 10) * 600000,
    recurring: false,
    rate: null,
    external_reference: null,
    integration_provider: null,
    permissions: null,
    project_name: `Project ${(k % 445) + 1}`,
    ...extra,
  });

  // One time entry and its report row. Workspace 1: one every 6 hours,
  // 1,500 of them; workspace 2: one every 2 days, 300 of them.
  const entry = (wid, k, start, extra = {}) => {
    const first = wid === WS[0];
    const user = first ? k % 12 : 100 + (k % 5);
    const offset = user % 3 === 0 ? 1 : user % 3 === 1 ? 0 : -5;
    const seconds = 1800 + (k % 8) * 900;
    return {
      user_id: 7000000 + user,
      username: `Member ${user}`,
      project_id: k % 5 === 4 ? null : (first ? 200000000 : 210000000) + (k % (first ? 445 : 30)) + 1,
      task_id: first && k % 3 === 0 ? 400000000 + (k % 260) : null,
      billable: k % 2 === 0,
      description: k % 10 === 0 ? '' : `Work item ${k}`,
      tag_ids: k % 4 === 0 ? [(first ? 600000 : 610000) + (k % 10), (first ? 600000 : 610000) + 1] : [],
      billable_amount_in_cents: k % 2 === 0 ? Math.round((seconds / 3600) * 8550) : null,
      hourly_rate_in_cents: k % 2 === 0 ? 8550 : null,
      currency: 'EUR',
      time_entries: [{ id: (first ? 3000000000 : 3100000000) + k, seconds, start: zoned(start, offset), stop: zoned(start + seconds * 1000, offset), at: zoned(start + seconds * 1000 + 5 * MINUTE, 0), at_tz: zoned(start + seconds * 1000 + 5 * MINUTE, offset) }],
      ...extra,
    };
  };

  const build = () => {
    const workspaces = WS.map((id, k) => ({
      id,
      organization_id: ORG,
      name: ['Studio', 'Side projects', 'Archive'][k],
      premium: k === 0,
      business_ws: false,
      admin: true,
      role: 'admin',
      suspended_at: null,
      default_hourly_rate: k === 0 ? 85.5 : null,
      rate_last_updated: null,
      default_currency: 'EUR',
      only_admins_may_create_projects: false,
      only_admins_may_create_tags: false,
      only_admins_see_team_dashboard: false,
      projects_billable_by_default: true,
      projects_private_by_default: false,
      reports_collapse: true,
      rounding: 1,
      rounding_minutes: 0,
      api_token: 'not-a-real-token',
      at: ts(T0 - 100 * DAY + k * DAY),
      logo_url: 'https://assets.example.com/logos/default.png',
      ical_url: null,
      ical_enabled: false,
      working_hours_in_minutes: 480,
      permissions: null,
    }));
    const users = { [WS[0]]: [], [WS[1]]: [], [WS[2]]: [] };
    for (let k = 0; k < 12; k += 1) users[WS[0]].push({ ...userOf(WS[0], k), inactive: k === 11, is_active: k !== 11, is_admin: k === 0, role: k === 0 ? 'admin' : 'user' });
    for (let k = 0; k < 5; k += 1) users[WS[1]].push({ ...userOf(WS[1], k), inactive: false, is_active: true, is_admin: k === 0, role: k === 0 ? 'admin' : 'user' });
    users[WS[2]].push({ ...userOf(WS[0], 0), inactive: false, is_active: true, is_admin: true, role: 'admin' });
    const groups = {
      [WS[0]]: [0, 1, 2].map((k) => ({ group_id: 800000 + k, name: `Team ${k}`, workspaces: [WS[0]], at: ts(T0 + k * DAY), permissions: null, users: users[WS[0]].filter((u, i) => i % 3 === k).map((u) => ({ user_id: u.id, name: u.fullname, avatar_url: '', inactive: false, joined: true })) })),
      [WS[1]]: [{ group_id: 800010, name: 'Weekend crew', workspaces: [WS[1]], at: ts(T0), permissions: null, users: users[WS[1]].map((u) => ({ user_id: u.id, name: u.fullname, avatar_url: '', inactive: false, joined: true })) }],
      [WS[2]]: [],
    };
    // Projects: 450 in workspace 1 (five of them deleted), 30 in workspace 2.
    const projects = {
      [WS[0]]: Array.from({ length: 450 }, (_, k) => project(WS[0], k + 1, T0 + k * 12 * HOUR, k % 90 === 7 ? { status: 'deleted', active: false, server_deleted_at: ts(T0 + k * 12 * HOUR) } : {})),
      [WS[1]]: Array.from({ length: 30 }, (_, k) => project(WS[1], k + 1, T0 + k * 5 * DAY)),
      [WS[2]]: [],
    };
    const clients = {
      [WS[0]]: Array.from({ length: 40 }, (_, k) => ({ id: 300000 + k, wid: WS[0], name: `Client ${k}`, archived: k % 5 === 4, at: ts(T0 + k * DAY), creator_id: 7000000, notes: k % 3 ? null : `Notes about client ${k}`, external_reference: null, integration_provider: null, permissions: null })),
      [WS[1]]: Array.from({ length: 5 }, (_, k) => ({ id: 310000 + k, wid: WS[1], name: `Side client ${k}`, archived: false, at: ts(T0 + k * DAY), creator_id: 7000100, notes: null, external_reference: null, integration_provider: null, permissions: null })),
      [WS[2]]: [],
    };
    const tags = {
      [WS[0]]: Array.from({ length: 250 }, (_, k) => ({ id: 600000 + k, workspace_id: WS[0], name: `tag-${k}`, at: ts(T0 + k * HOUR), creator_id: 7000000, deleted_at: null, integration_provider: null, permissions: null })),
      [WS[1]]: Array.from({ length: 10 }, (_, k) => ({ id: 610000 + k, workspace_id: WS[1], name: `side-${k}`, at: ts(T0 + k * HOUR), creator_id: 7000100, deleted_at: null, integration_provider: null, permissions: null })),
      [WS[2]]: [],
    };
    const tasks = { [WS[0]]: Array.from({ length: 260 }, (_, k) => task(WS[0], k, T0 + k * DAY)), [WS[1]]: [], [WS[2]]: [] };
    const entries = {
      [WS[0]]: Array.from({ length: 1500 }, (_, k) => entry(WS[0], k, MIDNIGHT - k * 6 * HOUR - 3 * HOUR)),
      [WS[1]]: Array.from({ length: 300 }, (_, k) => entry(WS[1], k, MIDNIGHT - k * 48 * HOUR - 5 * HOUR)),
      [WS[2]]: Array.from({ length: 20 }, (_, k) => entry(WS[2], k, MIDNIGHT - k * DAY - 2 * HOUR)),
    };
    const me = { id: 7000000, api_token: 'not-a-real-token', email: 'member0@example.com', fullname: 'Member 0', timezone: 'Europe/Berlin', default_workspace_id: WS[0], beginning_of_week: 1, image_url: 'https://assets.example.com/avatars/member0.png', created_at: '2023-05-02T08:00:00.000Z', updated_at: '2025-11-02T10:00:00.000Z', openid_email: null, openid_enabled: false, country_id: 82, has_password: true, at: '2025-11-02T10:00:00.000Z', intercom_hash: 'x', oauth_providers: [], authorization_updated_at: '2025-01-01T00:00:00.000Z' };
    const organizations = [{ id: ORG, name: 'Example Studio', pricing_plan_id: 0, created_at: '2023-05-02T08:00:00.000Z', at: '2025-06-01T00:00:00.000Z', server_deleted_at: null, is_multi_workspace_enabled: true, suspended_at: null, user_count: 13, trial_info: null, is_chargify: false, max_workspaces: 20, admin: true, owner: true, permissions: null, max_data_retention_days: null }];
    data = { workspaces, users, groups, projects, clients, tags, tasks, entries, me, organizations };
  };
  build();

  const pageOf = (req, rows, { max, fallback }) => {
    const page = req.query.has('page') ? Number(req.query.get('page')) : 1;
    const perPage = req.query.has('per_page') ? Math.min(Number(req.query.get('per_page')), max) : fallback;
    if (!(page >= 1) || !(perPage >= 1)) return null;
    return { page, perPage, rows: rows.slice((page - 1) * perPage, page * perPage) };
  };

  const report = (req, wid) => {
    const body = req.body && typeof req.body === 'object' ? req.body : null;
    if (!body || !Object.keys(body).length) return text(400, 'At least one parameter must be set');
    const { start_date: startDate, end_date: endDate } = body;
    const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
    if (!isDay(startDate) || !isDay(endDate)) return text(400, "Invalid 'start_date' value");
    if (!(startDate < endDate)) return text(400, 'start_date must be earlier than end_date');
    if (body.order_by !== undefined && !['date', 'user', 'duration', 'description', 'last_update'].includes(body.order_by)) return text(400, "Invalid 'order_by' value, allowed values are: 'date', 'user', 'duration', 'description', 'last_update'");
    const size = body.page_size === undefined || body.page_size === null ? 50 : Number(body.page_size);
    const first = body.first_row_number === undefined || body.first_row_number === null ? 1 : Number(body.first_row_number);
    const lo = Date.parse(`${startDate}T00:00:00Z`);
    const hi = Date.parse(`${endDate}T00:00:00Z`) + DAY;
    let rows = data.entries[wid].filter((r) => {
      const t = Date.parse(r.time_entries[0].start);
      return t >= lo && t < hi;
    });
    rows = rows.slice().sort((a, b) => Date.parse(a.time_entries[0].start) - Date.parse(b.time_entries[0].start) || a.time_entries[0].id - b.time_entries[0].id);
    if (body.order_dir === 'DESC') rows.reverse();
    const out = rows.slice(first - 1, first - 1 + size).map((r, i) => ({ ...r, row_number: first + i }));
    const headers = { 'x-range-start': startDate, 'x-range-end': endDate };
    if (first - 1 + size < rows.length) {
      headers['x-next-id'] = String(rows[first - 1 + size].time_entries[0].id);
      headers['x-next-row-number'] = String(first + size);
    }
    return { json: out, headers };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${TOKEN}:api_token`).toString('base64')}`) return text(403, 'Incorrect username and/or password');
    calls += 1;
    if (calls === 7) return { status: 429, text: 'Too Many Requests', headers: { 'retry-after': '1' } };
    const p = req.path;
    let m = /^\/reports\/api\/v3\/workspace\/(\d+)\/search\/time_entries$/.exec(p);
    if (m) {
      if (req.method !== 'POST') return text(405, 'Method Not Allowed');
      const wid = Number(m[1]);
      if (!data.entries[wid]) return text(403, 'Workspace not found/accessible');
      return report(req, wid);
    }
    if (req.method !== 'GET') return text(405, 'Method Not Allowed');
    if (p === '/api/v9/me') return { json: data.me };
    if (p === '/api/v9/me/organizations') return { json: data.organizations };
    if (p === '/api/v9/me/workspaces') return { json: data.workspaces };
    m = /^\/api\/v9\/workspaces\/(\d+)\/(users|projects|clients|tags|tasks)$/.exec(p);
    if (m) {
      const wid = Number(m[1]);
      if (!data.users[wid]) return text(403, 'Incorrect workspace');
      const what = m[2];
      if (what === 'users') return { json: data.users[wid] };
      if (what === 'clients') {
        const status = req.query.get('status') || 'active';
        if (!['active', 'archived', 'both'].includes(status)) return text(400, 'Invalid status');
        return { json: data.clients[wid].filter((c) => status === 'both' || c.archived === (status === 'archived')) };
      }
      const since = req.query.has('since') ? Number(req.query.get('since')) : null;
      if (req.query.has('since') && !Number.isInteger(since)) return text(400, 'Invalid since');
      const changed = (row) => since === null || Date.parse(row.at) >= since * 1000;
      if (what === 'projects') {
        const active = req.query.get('active');
        let rows = data.projects[wid].filter((r) => (since === null ? r.status !== 'deleted' : changed(r)));
        if (active === 'true' || active === 'false') rows = rows.filter((r) => r.active === (active === 'true'));
        const page = pageOf(req, rows, { max: 200, fallback: 151 });
        return page ? { json: page.rows } : text(400, 'Invalid paging');
      }
      if (what === 'tags') {
        const page = pageOf(req, data.tags[wid], { max: 200, fallback: 200 });
        return page ? { json: page.rows } : text(400, 'Invalid paging');
      }
      // tasks
      let rows = data.tasks[wid].filter(changed);
      if (req.query.get('active') !== 'both') rows = rows.filter((r) => r.active === (req.query.get('active') !== 'false'));
      if (req.query.get('sort_field') === 'created_at') rows = rows.slice().sort((a, b) => a.id - b.id);
      const page = pageOf(req, rows, { max: 100, fallback: 50 });
      if (!page) return text(400, 'Invalid paging');
      return { json: { data: page.rows, page: page.page, per_page: page.perPage, sort_field: req.query.get('sort_field') || 'name', sort_order: req.query.get('sort_order') || 'ASC', total_count: rows.length } };
    }
    m = /^\/api\/v9\/organizations\/(\d+)\/workspaces\/(\d+)\/groups$/.exec(p);
    if (m) {
      if (Number(m[1]) !== ORG || !data.groups[Number(m[2])]) return text(404, 'Resource can not be found');
      return { json: data.groups[Number(m[2])] };
    }
    return text(404, 'Resource can not be found');
  };

  return {
    token: TOKEN,
    handler,
    data: () => data,
    MIDNIGHT,
    // A new member in workspace 1; two new projects, one deleted and one
    // changed in workspace 2; a new client and tag; a new task and one
    // marked done; three new time entries in workspace 1 and one in
    // workspace 2, and one entry of the last days edited.
    advance: () => {
      const now = Date.now();
      data.users[WS[0]].push({ ...userOf(WS[0], 12), inactive: false, is_active: true, is_admin: false, role: 'user' });
      data.projects[WS[0]].push(project(WS[0], 451, now - 20 * MINUTE), project(WS[0], 452, now - 15 * MINUTE));
      Object.assign(data.projects[WS[0]][9], { status: 'deleted', active: false, server_deleted_at: ts(now - 10 * MINUTE), at: ts(now - 10 * MINUTE) });
      Object.assign(data.projects[WS[1]][3], { name: 'Project 4 (renamed)', at: ts(now - 5 * MINUTE) });
      data.clients[WS[0]].push({ id: 300040, wid: WS[0], name: 'Client 40', archived: false, at: ts(now - HOUR), creator_id: 7000000, notes: null, external_reference: null, integration_provider: null, permissions: null });
      data.tags[WS[0]].push({ id: 600250, workspace_id: WS[0], name: 'tag-250', at: ts(now - HOUR), creator_id: 7000000, deleted_at: null, integration_provider: null, permissions: null });
      data.tasks[WS[0]].push(task(WS[0], 260, now - 30 * MINUTE));
      Object.assign(data.tasks[WS[0]][5], { active: false, at: ts(now - 25 * MINUTE) });
      for (let k = 0; k < 3; k += 1) data.entries[WS[0]].push(entry(WS[0], 1500 + k, Math.min(now, MIDNIGHT + DAY - HOUR) - (40 - k * 10) * MINUTE));
      data.entries[WS[1]].push(entry(WS[1], 300, Math.min(now, MIDNIGHT + DAY - HOUR) - 50 * MINUTE));
      data.entries[WS[0]][4].description = 'Work item 4 (edited)';
    },
  };
};

module.exports = { createTogglApi, ORIGIN, WS, ORG, T0 };
