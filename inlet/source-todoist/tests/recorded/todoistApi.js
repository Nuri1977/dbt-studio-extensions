'use strict';
// Recorded Todoist API (the unified API v1, https://api.todoist.com/api/v1)
// for the tests, written by hand from Todoist's own API reference
// (developer.todoist.com/api/v1), in the shape it documents. NOT captured
// from a real account: every record here is sample data made up for the
// tests.
//
// Signed in with Authorization: Bearer <token>; a wrong token answers 401
// with Todoist's error object { error, error_code, error_tag, http_code,
// error_extra }. Lists are paged with limit (1 to 200, default 50; more is
// a 400) and an opaque cursor from next_cursor (null on the last page):
// { results, next_cursor }. GET /user is one object. Completed tasks (GET
// /tasks/completed/by_completion_date) need since (inclusive) and until
// (exclusive), at most 3 months apart, and answer { items, next_cursor },
// with next_cursor left out on the last page. GET /comments needs exactly
// one of task_id or project_id.
// GET /activities takes date_from (inclusive) and date_to (exclusive), newest
// event first. One 429 on the way, with Retry-After.

const ORIGIN = 'https://api.todoist.com';
const TOKEN = 'recorded-todoist-token-not-a-real-one-0000';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2024-06-01T09:00:00Z');
const USER_ID = '1234567';
const COUNTS = { projects: 12, archived: 4, sections: 40, tasks: 450, completed: 600, labels: 15, activities: 480 };

const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const pad = (k, n) => String(k).padStart(n, '0');
const fail = (status, error, tag, code) => ({ status, json: { error, error_code: code, error_extra: {}, error_tag: tag, http_code: status } });
const cursorOf = (offset) => `${Buffer.from(String(offset)).toString('base64url')}.c${offset}`;
const offsetOf = (cursor) => Number(Buffer.from(String(cursor).split('.')[0], 'base64url').toString());

const projectId = (k) => `6Xproj${pad(k, 10)}`;
const sectionId = (k) => `6Fsect${pad(k, 10)}`;
const taskId = (k) => `6Xtask${pad(k, 10)}`;
const userId = (k) => (k === 0 ? USER_ID : String(2000000 + k));

const createTodoistApi = () => {
  let data;
  let calls = 0;
  const NOW = Date.now();
  // Completed tasks: one every 8 hours for 200 days from DAY0 (UTC midnight
  // 201 days back), so counts do not change with the time of day.
  const DAY0 = Math.floor((NOW - 201 * DAY) / DAY) * DAY;
  // Activity log: one event every 30 minutes, the newest at END (UTC
  // midnight today, less a minute), 10 days back.
  const END = Math.floor(NOW / DAY) * DAY - MINUTE;

  const project = (k, archived = false) => ({
    id: projectId(k),
    name: k === 0 ? 'Inbox' : archived ? `Old project ${k}` : `Project ${k}`,
    description: k % 3 === 0 ? '' : `Description of project ${k}`,
    color: ['berry_red', 'blue', 'green', 'charcoal'][k % 4],
    icon: null,
    view_style: k % 4 === 1 ? 'board' : 'list',
    order_key: `a${k}`,
    default_order_key: null,
    parent_id: k > 8 && !archived ? projectId(1) : null,
    is_collapsed: false,
    is_archived: archived,
    is_deleted: false,
    is_favorite: k === 2,
    is_frozen: false,
    is_shared: !archived && [2, 4, 6].includes(k),
    inbox_project: k === 0,
    can_assign_tasks: [2, 4, 6].includes(k),
    can_comment: true,
    creator_uid: USER_ID,
    created_at: iso(T0 + k * DAY),
    updated_at: iso(T0 + k * DAY + 30 * DAY),
    public_key: `pk-${k}`,
    access: { visibility: 'restricted', configuration: {} },
    role: [2, 4, 6].includes(k) ? 'CREATOR' : null,
  });

  const task = (k, at) => {
    const p = k % COUNTS.projects;
    return {
      user_id: USER_ID,
      id: taskId(k),
      project_id: projectId(p),
      section_id: k % 5 === 0 ? null : sectionId(k % COUNTS.sections),
      parent_id: k % 17 === 5 ? taskId(k - 1) : null,
      added_by_uid: USER_ID,
      assigned_by_uid: [2, 4, 6].includes(p) ? USER_ID : null,
      responsible_uid: [2, 4, 6].includes(p) ? userId((k % 3) + 1) : null,
      labels: k % 4 === 0 ? ['work', `label-${k % COUNTS.labels}`] : [],
      deadline: k % 11 === 0 ? { date: '2027-01-15', lang: 'en' } : null,
      duration: k % 9 === 0 ? { amount: 30, unit: 'minute' } : null,
      is_collapsed: false,
      checked: false,
      is_deleted: false,
      added_at: iso(at),
      completed_at: null,
      completed_by_uid: null,
      updated_at: iso(at + HOUR),
      due: k % 3 === 0 ? { date: '2027-01-0' + ((k % 9) + 1), timezone: null, string: 'every monday', lang: 'en', is_recurring: k % 6 === 0 } : null,
      priority: (k % 4) + 1,
      child_order: k,
      order_key: `t${k}`,
      content: `Task ${k}`,
      description: k % 2 ? `Notes for task ${k}` : '',
      note_count: 0,
      day_order: -1,
      completed_count: 0,
      postponed_count: k % 7,
      attribution: {},
    };
  };

  const completed = (k, at) => ({ ...task(10000 + k, at - 3 * DAY), id: `6Xdone${pad(k, 10)}`, checked: true, completed_at: iso(at), completed_by_uid: USER_ID, updated_at: iso(at), completed_count: 1 });

  const activity = (k, at) => ({
    id: k % 10 === 0 ? null : 900000 + k,
    object_type: ['item', 'item', 'note', 'project', 'section'][k % 5],
    object_id: k % 5 === 3 ? projectId(k % COUNTS.projects) : taskId(k % COUNTS.tasks),
    event_type: ['added', 'updated', 'completed', 'moved'][k % 4],
    event_date: iso(at),
    parent_project_id: projectId(k % COUNTS.projects),
    parent_item_id: k % 5 === 2 ? taskId(k % COUNTS.tasks) : null,
    initiator_id: k % 3 === 0 ? userId(1) : null,
    extra_data_id: null,
    extra_data: { content: `Task ${k % COUNTS.tasks}`, client: 'Todoist-Web' },
  });

  const comment = (id, k, at) => ({
    id,
    posted_uid: userId(k % 3),
    content: `Comment ${k}`,
    file_attachment: k % 4 === 0 ? { resource_type: 'file', file_name: `notes-${k}.pdf`, file_size: 1024 * k, file_type: 'application/pdf', file_url: `https://files.example.com/notes-${k}.pdf` } : null,
    uids_to_notify: k % 2 ? [userId(1)] : null,
    is_deleted: false,
    posted_at: iso(at),
    reactions: k % 5 === 0 ? { '👍': [userId(1)] } : null,
    attribution: {},
  });

  data = {
    projects: Array.from({ length: COUNTS.projects }, (_, k) => project(k)),
    archived: Array.from({ length: COUNTS.archived }, (_, k) => project(100 + k, true)),
    sections: Array.from({ length: COUNTS.sections }, (_, k) => ({
      id: sectionId(k), user_id: USER_ID, project_id: projectId(k % COUNTS.projects), added_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR + DAY),
      archived_at: k % 13 === 12 ? iso(T0 + 40 * DAY) : null, name: `Section ${k}`, description: k % 2 ? null : `About section ${k}`,
      order_key: `s${k}`, is_collapsed: false, is_archived: k % 13 === 12, is_deleted: false,
    })),
    tasks: Array.from({ length: COUNTS.tasks }, (_, k) => task(k, T0 + k * 6 * HOUR)),
    completed: Array.from({ length: COUNTS.completed }, (_, k) => completed(k, DAY0 + k * 8 * HOUR)),
    labels: Array.from({ length: COUNTS.labels }, (_, k) => ({ id: `21${pad(k, 6)}`, name: k === 0 ? 'work' : `label-${k}`, color: 'charcoal', order_key: `l${k}`, is_favorite: k < 2 })),
    collaborators: {},
    projectComments: {},
    taskComments: {},
    activities: Array.from({ length: COUNTS.activities }, (_, k) => activity(k, END - k * 30 * MINUTE)),
  };
  for (const k of [2, 4, 6]) data.collaborators[projectId(k)] = [0, 1, 2, 3].map((u) => ({ id: userId(u), name: u === 0 ? 'Sam Reader' : `Teammate ${u}`, email: u === 0 ? 'reader@example.com' : `teammate${u}@example.com` }));
  for (let k = 0; k < COUNTS.projects; k += 1) data.projectComments[projectId(k)] = Array.from({ length: k % 3 }, (_, j) => comment(`7Pc${pad(k, 4)}${j}`, k + j, T0 + k * DAY + j * HOUR));
  for (let k = 0; k < COUNTS.tasks; k += 10) data.taskComments[taskId(k)] = [0, 1].map((j) => comment(`7Tc${pad(k, 6)}${j}`, k + j, T0 + k * 6 * HOUR + (j + 1) * HOUR));

  // A page of a list: limit (1 to 200, default 50) and the cursor.
  const page = (req, rows, key = 'results', omitLast = false) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) return fail(400, 'Invalid argument value', 'INVALID_ARGUMENT_VALUE', 20);
    const cursor = req.query.get('cursor');
    if (cursor && !/^[0-9a-zA-Z_-]+\.[0-9a-zA-Z_-]+$/.test(cursor)) return fail(400, 'Invalid argument value', 'INVALID_ARGUMENT_VALUE', 20);
    const offset = cursor ? offsetOf(cursor) : 0;
    const out = rows.slice(offset, offset + limit);
    const more = offset + limit < rows.length;
    const json = { [key]: out };
    if (more) json.next_cursor = cursorOf(offset + limit);
    else if (!omitLast) json.next_cursor = null;
    return { json };
  };

  const range = (req, maxDays) => {
    const since = Date.parse(req.query.get('since') || '');
    const until = Date.parse(req.query.get('until') || '');
    if (!Number.isFinite(since) || !Number.isFinite(until)) return { error: fail(400, 'Required argument is missing', 'ARGUMENT_MISSING', 19) };
    if (until - since > maxDays * DAY) return { error: fail(400, 'Date range is too large', 'INVALID_DATE_RANGE', 20) };
    return { since, until };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'Invalid token', 'AUTH_INVALID_TOKEN', 401);
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests', error_code: 35, error_extra: { retry_after: 1 }, error_tag: 'MAX_REQUESTS_REACHED', http_code: 429 } };
    if (req.method !== 'GET') return fail(405, 'Method not allowed', 'METHOD_NOT_ALLOWED', 405);
    const p = req.path.replace(/^\/api\/v1/, '');
    if (!req.path.startsWith('/api/v1/')) return fail(404, 'Not found', 'NOT_FOUND', 404);
    if (p === '/user') {
      return { json: { id: USER_ID, email: 'reader@example.com', full_name: 'Sam Reader', tz_info: { timezone: 'Europe/Skopje', gmt_string: '+01:00', hours: 1, minutes: 0, is_dst: 0 }, lang: 'en', start_page: 'today', start_day: 1, next_week: 1, days_off: [6, 7], inbox_project_id: projectId(0), is_premium: true, premium_status: 'current_personal_plan', premium_until: '2027-06-01T00:00:00Z', karma: 4821.0, daily_goal: 5, weekly_goal: 25, verification_status: 'verified', theme_id: '11', websocket_url: 'wss://ws.example.com', date_format: 0, time_format: 0, has_password: true, mfa_enabled: false } };
    }
    if (p === '/projects') return page(req, data.projects);
    if (p === '/projects/archived') return page(req, data.archived);
    let m = /^\/projects\/([^/]+)\/collaborators$/.exec(p);
    if (m) {
      if (!data.projects.some((x) => x.id === m[1])) return fail(404, 'Project not found', 'NOT_FOUND', 404);
      return page(req, data.collaborators[m[1]] || []);
    }
    if (p === '/sections') return page(req, data.sections);
    if (p === '/tasks') return page(req, data.tasks.filter((t) => !t.checked));
    if (p === '/tasks/completed/by_completion_date') {
      const r = range(req, 92);
      if (r.error) return r.error;
      return page(req, data.completed.filter((t) => Date.parse(t.completed_at) >= r.since && Date.parse(t.completed_at) < r.until), 'items', true);
    }
    if (p === '/labels') return page(req, data.labels);
    if (p === '/comments') {
      const task = req.query.get('task_id');
      const proj = req.query.get('project_id');
      if ((task && proj) || (!task && !proj)) return fail(400, 'Exactly one of task_id or project_id arguments is required', 'INVALID_ARGUMENT_VALUE', 20);
      return page(req, task ? data.taskComments[task] || [] : data.projectComments[proj] || []);
    }
    if (p === '/activities') {
      const from = req.query.has('date_from') ? Date.parse(req.query.get('date_from')) : -Infinity;
      const to = req.query.has('date_to') ? Date.parse(req.query.get('date_to')) : Infinity;
      if (Number.isNaN(from) || Number.isNaN(to)) return fail(400, 'Invalid argument value', 'INVALID_ARGUMENT_VALUE', 20);
      const rows = data.activities.filter((e) => Date.parse(e.event_date) >= from && Date.parse(e.event_date) < to).sort((a, b) => Date.parse(b.event_date) - Date.parse(a.event_date));
      return page(req, rows);
    }
    return fail(404, 'Not found', 'NOT_FOUND', 404);
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    data: () => data,
    // A new project and a new active task; one task renamed; three tasks
    // completed in the last half hour; two new activity log events.
    advance: () => {
      const now = Date.now();
      data.projects.push(project(COUNTS.projects));
      data.tasks.push({ ...task(COUNTS.tasks, now - HOUR), content: 'A new task' });
      data.tasks[3] = { ...data.tasks[3], content: 'Task 3 (renamed)', updated_at: iso(now - 15 * MINUTE) };
      for (let k = 0; k < 3; k += 1) data.completed.push(completed(COUNTS.completed + k, now - (30 - k * 10) * MINUTE));
      for (let k = 0; k < 2; k += 1) data.activities.push(activity(COUNTS.activities + k, now - (10 - k * 5) * MINUTE));
    },
  };
};

module.exports = { createTodoistApi, ORIGIN, TOKEN };
