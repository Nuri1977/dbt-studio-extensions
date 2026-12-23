'use strict';
// Recorded Basecamp API for the tests, written by hand in the shape of
// Basecamp's own API reference (github.com/basecamp/bc3-api); NOT captured
// from a real account.
//
// Launchpad's token endpoint (POST /authorization/token with
// grant_type=refresh_token, refresh_token, client_id and client_secret, as a
// form; it answers access_token, token_type, expires_in (two weeks) and
// refresh_token, here the same refresh token again, since the reference does
// not say Launchpad replaces it) and the API at
// https://3.basecampapi.com/<account>: every request needs "Authorization:
// Bearer <token>" and a User-Agent with the app's name and a contact in
// parentheses (400 without one). Lists are plain JSON arrays, paged with
// Basecamp's geared ratio (15 on page 1, 30 on page 2, 50 on page 3, then
// 100), the next page as the rel="next" URL of the Link header (no Link
// header on the last page) and X-Total-Count. /projects.json lists active
// projects (status=archived or trashed for the others), newest first;
// /people.json everyone visible; /projects/recordings.json takes a required
// type (Todo, Message, Comment ...), bucket (project IDs, comma separated;
// default every active project), status (default active), sort (created_at
// or updated_at) and direction (desc by default). /my/profile.json is the
// person signed in. An unknown account answers 404 with "Reason: Account
// Inactive"; errors as { "error": "..." }; one 429 with Retry-After on the
// way.

const API = 'https://3.basecampapi.com';
const LAUNCHPAD = 'https://launchpad.37signals.com';
const ACCOUNT = '999999999';
const CLIENT_ID = 'recorded-basecamp-client';
const CLIENT_SECRET = 'recorded-basecamp-secret';
const REFRESH = 'recorded-basecamp-refresh';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

const ts = (t) => new Date(t).toISOString();
const fail = (status, error, headers) => ({ status, headers, json: { error } });
const gear = (page) => (page === 1 ? 15 : page === 2 ? 30 : page === 3 ? 50 : 100);

// How many of each kind of recording, and how many were last changed
// before 2025 (left out by the start date).
const KINDS = {
  Todolist: { count: 60, old: 10 },
  Todo: { count: 900, old: 100 },
  Message: { count: 120, old: 20 },
  Comment: { count: 1500, old: 200 },
  Document: { count: 80, old: 10 },
  Upload: { count: 70, old: 10 },
  'Schedule::Entry': { count: 90, old: 15 },
  'Kanban::Card': { count: 200, old: 25 },
  'Question::Answer': { count: 150, old: 30 },
};
const PATHS = { Todolist: 'todolists', Todo: 'todos', Message: 'messages', Comment: 'comments', Document: 'documents', Upload: 'uploads', 'Schedule::Entry': 'schedule_entries', 'Kanban::Card': 'card_tables/cards', 'Question::Answer': 'question_answers' };
const OFFSET = { Todolist: 1, Todo: 2, Message: 3, Comment: 4, Document: 5, Upload: 6, 'Schedule::Entry': 7, 'Kanban::Card': 8, 'Question::Answer': 9 };

const createBasecampApi = () => {
  let data;
  let calls = 0;
  let accessN = 0;
  const access = new Set();

  const projectId = (k) => 2085958000 + k;
  const personId = (k) => 1049715900 + k;
  const person = (k) => ({
    id: personId(k),
    attachable_sgid: `BAh7sgid${k}`,
    name: `Person ${k}`,
    personable_type: k === 39 ? 'Agent' : 'User',
    title: k % 3 ? 'Designer' : 'Manager',
    tagline: null,
    location: k % 2 ? 'Chicago, IL' : 'Skopje',
    created_at: ts(T0 - 300 * DAY + k * DAY),
    updated_at: ts(T0 - 100 * DAY + k * DAY),
    email_address: k % 4 ? `person${k}@example.com` : 'p••••@•••••••.•••',
    bio: null,
    admin: k === 0,
    owner: k === 0,
    client: k >= 35,
    employee: k < 35,
    time_zone: 'America/Chicago',
    avatar_url: `${API}/${ACCOUNT}/people/av${k}/avatar`,
    company: { id: k >= 35 ? 1033447818 : 1033447817, name: k >= 35 ? 'Client Co' : 'Honcho Design' },
    can_ping: true,
    can_manage_projects: k < 10,
    can_manage_people: k < 5,
    can_access_timesheet: true,
    can_access_hill_charts: true,
  });
  const project = (k, status) => ({
    id: projectId(k),
    status,
    created_at: ts(T0 - 200 * DAY + k * 10 * DAY),
    updated_at: ts(T0 + k * 5 * DAY),
    name: `Project ${k}`,
    description: k % 2 ? `About project ${k}` : '',
    purpose: k === 0 ? 'company_hq' : 'topic',
    clients_enabled: k % 5 === 0,
    timesheet_enabled: true,
    color: null,
    bookmark_url: `${API}/${ACCOUNT}/my/bookmarks/b${k}.json`,
    url: `${API}/${ACCOUNT}/projects/${projectId(k)}.json`,
    app_url: `https://3.basecamp.com/${ACCOUNT}/projects/${projectId(k)}`,
    dock: [
      { id: projectId(k) * 10 + 1, title: 'Message Board', name: 'message_board', enabled: true, position: 1, url: `${API}/${ACCOUNT}/message_boards/${projectId(k) * 10 + 1}.json` },
      { id: projectId(k) * 10 + 2, title: 'To-dos', name: 'todoset', enabled: true, position: 2, url: `${API}/${ACCOUNT}/todosets/${projectId(k) * 10 + 2}.json` },
      { id: projectId(k) * 10 + 7, title: 'Card Table', name: 'kanban_board', enabled: k % 2 === 0, position: 7, url: `${API}/${ACCOUNT}/card_tables/${projectId(k) * 10 + 7}.json` },
    ],
    bookmarked: k < 3,
    starred: k === 0,
  });

  const recording = (type, k, updated) => {
    const id = 1069000000 + OFFSET[type] * 100000 + k;
    const p = k % 12;
    const parentOf = {
      Todolist: { id: projectId(p) * 10 + 2, title: 'To-dos', type: 'Todoset' },
      Todo: { id: 1069000000 + OFFSET.Todolist * 100000 + (k % 60), title: `List ${k % 60}`, type: 'Todolist' },
      Message: { id: projectId(p) * 10 + 1, title: 'Message Board', type: 'Message::Board' },
      Comment: { id: 1069000000 + OFFSET.Message * 100000 + (k % 120), title: `Message ${k % 120}`, type: 'Message' },
      Document: { id: projectId(p) * 10 + 3, title: 'Docs & Files', type: 'Vault' },
      Upload: { id: projectId(p) * 10 + 3, title: 'Docs & Files', type: 'Vault' },
      'Schedule::Entry': { id: projectId(p) * 10 + 4, title: 'Calendar', type: 'Schedule' },
      'Kanban::Card': { id: projectId(p) * 10 + 70 + (k % 3), title: ['Triage', 'In progress', 'Done'][k % 3], type: k % 3 === 0 ? 'Kanban::Triage' : k % 3 === 2 ? 'Kanban::DoneColumn' : 'Kanban::Column' },
      'Question::Answer': { id: projectId(p) * 10 + 60, title: 'What did you work on today?', type: 'Question' },
    }[type];
    const title = {
      Todolist: `List ${k}`, Todo: `To-do ${k}`, Message: `Message ${k}`, Comment: `Re: Message ${k % 120}`, Document: `Document ${k}`, Upload: `file-${k}.pdf`,
      'Schedule::Entry': `Meeting ${k}`, 'Kanban::Card': `Card ${k}`, 'Question::Answer': 'Answer to "What did you work on today?"',
    }[type];
    const base = {
      id,
      status: 'active',
      visible_to_clients: k % 10 === 0,
      created_at: ts(updated - 3 * DAY),
      updated_at: ts(updated),
      title,
      inherits_status: true,
      type,
      url: `${API}/${ACCOUNT}/buckets/${projectId(p)}/${PATHS[type]}/${id}.json`,
      app_url: `https://3.basecamp.com/${ACCOUNT}/buckets/${projectId(p)}/${PATHS[type]}/${id}`,
      bookmark_url: `${API}/${ACCOUNT}/my/bookmarks/r${id}.json`,
      comments_count: type === 'Comment' ? undefined : k % 4,
      boosts_count: 0,
      parent: { ...parentOf, url: `${API}/${ACCOUNT}/x/${parentOf.id}.json`, app_url: `https://3.basecamp.com/${ACCOUNT}/x/${parentOf.id}` },
      bucket: { id: projectId(p), name: `Project ${p}`, type: 'Project' },
      creator: person(k % 40),
    };
    if (type === 'Comment') delete base.comments_count;
    const more = {
      Todolist: { position: (k % 8) + 1, description: '', description_attachments: [], completed: k % 9 === 0, completed_ratio: `${k % 6}/5`, name: `List ${k}`, color: null, todos_url: `${API}/${ACCOUNT}/todolists/${id}/todos.json` },
      Todo: { position: (k % 20) + 1, description: k % 3 ? '' : `<div>Details ${k}</div>`, description_attachments: [], completed: k % 4 === 0, content: `To-do ${k}`, starts_on: k % 5 ? null : '2025-03-01', due_on: k % 2 ? null : '2025-06-30', assignees: k % 3 ? [person(k % 35)] : [], completion_subscribers: [], subtasks_count: k % 3, subtasks_completed_count: k % 2 ? 0 : k % 3, steps: [] },
      Message: { content: `<div>Hello from message ${k}</div>`, content_attachments: [], subject: `Message ${k}` },
      Comment: { content: `<div>Comment ${k}</div>`, content_attachments: [], boosts: [] },
      Document: { position: k + 1, content: `<div>Doc ${k}</div>`, content_attachments: [], color: null },
      Upload: { position: k + 1, description: '', description_attachments: [], content_type: k % 2 ? 'application/pdf' : 'image/png', byte_size: 1024 * (k + 1), filename: `file-${k}.${k % 2 ? 'pdf' : 'png'}`, download_url: `${API}/${ACCOUNT}/blobs/b${k}/download/file`, width: k % 2 ? null : 800, height: k % 2 ? null : 600, color: null },
      'Schedule::Entry': { description: '<div>Agenda</div>', description_attachments: [], summary: `Meeting ${k}`, all_day: k % 6 === 0, highlighted: false, starts_at: ts(updated + 2 * DAY), ends_at: ts(updated + 2 * DAY + HOUR), join_url: null, participants: [person(k % 35), person((k + 1) % 35)] },
      'Kanban::Card': { position: (k % 10) + 1, description: `Card ${k} details`, description_attachments: [], completed: k % 3 === 2, content: `Card ${k}`, due_on: k % 4 ? null : '2025-09-01', assignees: k % 2 ? [person(k % 35)] : [], completion_subscribers: [], comment_count: k % 4, steps: k % 5 ? [] : [{ id: id + 900000, title: 'Step 1', completed: false }], subtasks_count: k % 5 ? 0 : 1, subtasks_completed_count: 0 },
      'Question::Answer': { content: `<div>Worked on ${k}</div>`, content_attachments: [], group_on: ts(updated).slice(0, 10) },
    }[type];
    return { ...base, ...more };
  };

  const build = () => {
    const projects = Array.from({ length: 12 }, (_, k) => project(k, 'active')).concat(Array.from({ length: 3 }, (_, k) => project(12 + k, 'archived')));
    const people = Array.from({ length: 40 }, (_, k) => person(k));
    const recordings = [];
    for (const [type, { count, old }] of Object.entries(KINDS)) {
      for (let k = 0; k < count; k += 1) {
        // The old ones in 2024; then one every 7 hours from 2025-01-01 01:00,
        // a little apart per kind.
        const updated = k < old ? T0 - (old - k) * DAY : T0 + HOUR + (k - old) * 7 * HOUR + OFFSET[type] * 60 * 1000;
        recordings.push(recording(type, k, updated));
      }
    }
    data = { projects, people, recordings, next: { ...Object.fromEntries(Object.entries(KINDS).map(([t, v]) => [t, v.count])) } };
  };
  build();

  // A geared page of a list, with Basecamp's Link and X-Total-Count headers.
  const page = (req, rows) => {
    const n = req.query.has('page') ? Number(req.query.get('page')) : 1;
    if (!(n >= 1)) return fail(400, 'page must be a positive number');
    let from = 0;
    for (let i = 1; i < n; i += 1) from += gear(i);
    const size = gear(n);
    const slice = rows.slice(from, from + size);
    const headers = { 'x-total-count': String(rows.length) };
    if (from + size < rows.length) {
      const q = new URLSearchParams(req.query);
      q.set('page', String(n + 1));
      headers.link = `<${API}${req.path}?${q.toString()}>; rel="next"`;
    }
    return { json: slice, headers };
  };

  const launchpad = (req) => {
    if (req.method !== 'POST' || req.path !== '/authorization/token') return fail(404, 'Not found');
    const b = req.body || {};
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client' } };
    if (b.grant_type !== 'refresh_token' || b.refresh_token !== REFRESH) return { status: 400, json: { error: 'invalid_grant', error_description: 'The refresh token is not valid' } };
    accessN += 1;
    const token = `recorded-basecamp-access-${accessN}`;
    access.add(token);
    return { json: { access_token: token, token_type: 'Bearer', expires_in: 1209600, refresh_token: REFRESH } };
  };

  const api = (req) => {
    if (!/\(.+\)/.test(req.headers['user-agent'] || '')) return fail(400, 'Please include a User-Agent header with your app name and a contact');
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!access.has(token) && token !== 'recorded-basecamp-pat') return fail(401, 'OAuth token is invalid or expired');
    const m = /^\/(\d+)(\/.*)$/.exec(req.path);
    if (!m || m[1] !== ACCOUNT) return fail(404, 'Not found', { reason: 'Account Inactive' });
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    const p = m[2];
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    if (p === '/my/profile.json') return { json: data.people[0] };
    if (p === '/people.json') return page(req, data.people);
    if (p === '/projects.json') {
      const status = req.query.get('status') || 'active';
      if (!['active', 'archived', 'trashed'].includes(status)) return fail(400, 'status must be active, archived or trashed');
      const rows = data.projects.filter((x) => x.status === status).sort((a, b) => b.created_at.localeCompare(a.created_at));
      return page(req, rows);
    }
    if (p === '/projects/recordings.json') {
      const type = req.query.get('type');
      if (!KINDS[type]) return fail(400, 'type is required, and must be one of Comment, Document, Door, Kanban::Card, Kanban::Step, Message, Question::Answer, Schedule::Entry, Todo, Todolist, Upload, Vault');
      const status = req.query.get('status') || 'active';
      const active = new Set(data.projects.filter((x) => x.status === 'active').map((x) => x.id));
      const buckets = req.query.get('bucket') ? req.query.get('bucket').split(',').map(Number) : null;
      const sort = req.query.get('sort') || 'created_at';
      if (!['created_at', 'updated_at'].includes(sort)) return fail(400, 'sort must be created_at or updated_at');
      const dir = req.query.get('direction') === 'asc' ? 1 : -1;
      const rows = data.recordings
        .filter((r) => r.type === type && r.status === status && (buckets ? buckets.includes(r.bucket.id) : active.has(r.bucket.id)))
        .sort((a, b) => dir * (a[sort].localeCompare(b[sort]) || a.id - b.id));
      return page(req, rows);
    }
    return fail(404, 'Not found');
  };

  return {
    account: ACCOUNT,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: REFRESH,
    launchpad,
    api,
    data: () => data,
    // New and changed data: 3 new to-dos and 2 changed ones (one completed),
    // a new comment, one message moved to the trash (it leaves the active
    // list), a changed card, a new person and a new project.
    advance: () => {
      const now = Date.now();
      const add = (type, at) => {
        const k = data.next[type];
        data.next[type] += 1;
        data.recordings.push(recording(type, k, at));
      };
      add('Todo', now - 3 * HOUR);
      add('Todo', now - 2 * HOUR);
      add('Todo', now - HOUR);
      add('Comment', now - 30 * 60 * 1000);
      const todo = (k) => data.recordings.find((r) => r.type === 'Todo' && r.title === `To-do ${k}`);
      Object.assign(todo(150), { completed: true, updated_at: ts(now - 20 * 60 * 1000) });
      Object.assign(todo(151), { content: 'To-do 151 (renamed)', updated_at: ts(now - 10 * 60 * 1000) });
      const message = data.recordings.find((r) => r.type === 'Message' && r.title === 'Message 50');
      Object.assign(message, { status: 'trashed', updated_at: ts(now - 15 * 60 * 1000) });
      const card = data.recordings.find((r) => r.type === 'Kanban::Card' && r.title === 'Card 77');
      Object.assign(card, { completed: true, parent: { ...card.parent, title: 'Done', type: 'Kanban::DoneColumn' }, updated_at: ts(now - 5 * 60 * 1000) });
      data.people.push(person(40));
      data.projects.push(project(15, 'active'));
    },
  };
};

module.exports = { createBasecampApi, API, LAUNCHPAD, ACCOUNT, T0, KINDS };
