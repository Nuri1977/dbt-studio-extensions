'use strict';
// Recorded ClickUp API (v2) for the tests: two workspaces with members,
// spaces (one archived), folders, lists in folders and lists outside them,
// and tasks, in the shape of ClickUp's API reference, served the way the
// endpoints answer: the personal token in Authorization (no Bearer), times as
// Unix milliseconds in text, archived=false on spaces, folders and lists,
// filtered workspace tasks 100 to a page from page 0 with last_page,
// date_updated_gt and include_closed, errors as { err, ECODE }, and one 429.
// Not captured from a real account.

const TOKEN = 'pk_recorded_sample_token';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
const ms = (t) => String(t);

const createClickupApi = () => {
  let tasks;
  let calls = 0;
  const workspaces = [{ id: '9010000001', name: 'Rosetta', color: '#7b68ee', avatar: null, members: [] }, { id: '9010000002', name: 'Side projects', color: '#ff7800', avatar: null, members: [] }];
  workspaces[0].members = Array.from({ length: 8 }, (_, k) => ({ user: { id: 1000 + k, username: `User ${k}`, email: `user${k}@example.com`, color: '#000000', initials: `U${k}`, role: k === 0 ? 1 : 3, last_active: ms(T0 + k * HOUR), date_joined: ms(T0 - 90 * 24 * HOUR), date_invited: ms(T0 - 91 * 24 * HOUR), profilePicture: null }, invited_by: { id: 1000 } }));
  workspaces[1].members = Array.from({ length: 3 }, (_, k) => ({ user: { id: 1000 + k, username: `User ${k}`, email: `user${k}@example.com`, color: '#000000', initials: `U${k}`, role: k === 0 ? 1 : 4, last_active: ms(T0), date_joined: ms(T0 - 10 * 24 * HOUR), date_invited: null, profilePicture: null } }));
  // space id, workspace, name, archived
  const spaces = [['90100100', 0, 'Product', false], ['90100101', 0, 'Data', false], ['90100102', 0, 'Old', true], ['90100103', 1, 'Personal', false]].map(([id, w, name, archived]) => ({ id, w, name, private: false, archived, statuses: [{ status: 'to do', type: 'open', orderindex: 0, color: '#d3d3d3' }, { status: 'in progress', type: 'custom', orderindex: 1, color: '#4194f6' }, { status: 'complete', type: 'closed', orderindex: 2, color: '#6bc950' }], multiple_assignees: true, features: { due_dates: { enabled: true } } }));
  const folders = [['90110001', '90100100', 'Roadmap'], ['90110002', '90100100', 'Bugs'], ['90110003', '90100101', 'Pipelines'], ['90110004', '90100103', 'Home']].map(([id, space, name], k) => ({ id, name, orderindex: k, override_statuses: false, hidden: false, archived: false, task_count: '0', space: { id: space, name: '' }, lists: [] }));
  const lists = [['901200001', '90110001', '90100100'], ['901200002', '90110001', '90100100'], ['901200003', '90110002', '90100100'], ['901200004', '90110003', '90100101'], ['901200005', '90110003', '90100101'], ['901200006', '90110004', '90100103'], ['901200007', null, '90100100'], ['901200008', null, '90100103'], ['901200009', null, '90100102']].map(([id, folder, space], k) => ({ id, name: `List ${k}`, orderindex: k, content: '', status: k % 2 ? { status: 'on track', color: '#00ff00', hide_label: false } : null, priority: k === 0 ? { priority: 'high', color: '#ffcc00' } : null, assignee: null, task_count: 0, due_date: k === 0 ? ms(T0 + 60 * 24 * HOUR) : null, start_date: null, folder: folder ? { id: folder, name: '', hidden: false, access: true } : { id: 'none', name: 'hidden', hidden: true, access: true }, space: { id: space, name: '', access: true }, archived: false, override_statuses: false, permission_level: 'create' }));

  const task = (w, k, updated) => {
    const list = lists[(w === 0 ? [0, 1, 2, 3, 4, 6] : [5, 7])[k % (w === 0 ? 6 : 2)]];
    const created = T0 + (w * 1000 + k) * 2 * HOUR;
    const closed = k % 5 === 0;
    return { id: `86${w}${String(k).padStart(6, '0')}`, custom_id: w === 0 ? `ROS-${k}` : null, custom_item_id: 0, name: `Task ${k}`, text_content: k % 3 ? '' : 'Notes for the task', description: '', status: closed ? { status: 'complete', color: '#6bc950', type: 'closed', orderindex: 2 } : { status: k % 2 ? 'in progress' : 'to do', color: '#4194f6', type: k % 2 ? 'custom' : 'open', orderindex: k % 2 }, orderindex: `${k}.00000000000000000000000000000000`, date_created: ms(created), date_updated: ms(updated || created + (k % 7) * HOUR), date_closed: closed ? ms(created + 30 * HOUR) : null, date_done: closed ? ms(created + 30 * HOUR) : null, archived: false, creator: { id: 1000 + (k % 8), username: `User ${k % 8}`, color: '', email: '', profilePicture: null }, assignees: k % 4 ? [{ id: 1000 + (k % 8), username: '', email: '' }] : [], watchers: [], checklists: [], tags: k % 6 ? [] : [{ name: 'urgent', tag_fg: '#fff', tag_bg: '#f00', creator: 1000 }], parent: k % 25 === 0 && k > 0 ? `86${w}${String(k - 1).padStart(6, '0')}` : null, priority: k % 9 === 0 ? { id: '2', priority: 'high', color: '#ffcc00', orderindex: '2' } : null, due_date: k % 4 ? null : ms(created + 5 * 24 * HOUR), start_date: null, points: null, time_estimate: k % 8 ? null : 7200000, custom_fields: k % 10 ? [] : [{ id: 'cf1', name: 'Effort', type: 'drop_down', value: 1 }], list: { id: list.id, name: list.name, access: true }, folder: { id: list.folder.id, name: '', hidden: false, access: true }, space: { id: list.space.id }, url: `https://app.clickup.com/t/86${w}${String(k).padStart(6, '0')}` };
  };
  const build = () => {
    tasks = [Array.from({ length: 260 }, (_, k) => task(0, k + 1)), Array.from({ length: 40 }, (_, k) => task(1, k + 1))];
  };
  build();

  const error = (status, err, ECODE) => ({ status, json: { err, ECODE } });
  const archivedOk = (req) => req.query.get('archived') === 'false';

  const handler = (req) => {
    if (req.headers.authorization !== TOKEN) return error(401, 'Token invalid', 'OAUTH_025');
    calls += 1;
    if (calls === 7) return { status: 429, headers: { 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 1), 'retry-after': '1' }, json: { err: 'Rate limit reached', ECODE: 'APP_002' } };
    const p = req.path.replace(/^\/api\/v2/, '');
    if (p === '/user') return { json: { user: { id: 1000, username: 'User 0', email: 'user0@example.com', color: '#000', profilePicture: null, initials: 'U0', week_start_day: 1, global_font_support: false, timezone: 'Europe/Skopje' } } };
    if (p === '/team') return { json: { teams: workspaces } };
    let m = /^\/team\/(\d+)\/space$/.exec(p);
    if (m) {
      const w = workspaces.findIndex((x) => x.id === m[1]);
      if (w < 0) return error(401, 'Team not authorized', 'OAUTH_027');
      return { json: { spaces: spaces.filter((s) => s.w === w && (!archivedOk(req) || !s.archived)).map(({ w: _w, ...s }) => s) } };
    }
    m = /^\/space\/(\d+)\/folder$/.exec(p);
    if (m) return { json: { folders: folders.filter((f) => f.space.id === m[1]) } };
    m = /^\/folder\/(\d+)\/list$/.exec(p);
    if (m) return { json: { lists: lists.filter((l) => l.folder.id === m[1]) } };
    m = /^\/space\/(\d+)\/list$/.exec(p);
    if (m) return { json: { lists: lists.filter((l) => l.folder.id === 'none' && l.space.id === m[1]) } };
    m = /^\/team\/(\d+)\/task$/.exec(p);
    if (m) {
      const w = workspaces.findIndex((x) => x.id === m[1]);
      if (w < 0) return error(401, 'Team not authorized', 'OAUTH_027');
      const since = Number(req.query.get('date_updated_gt') || 0);
      const closed = req.query.get('include_closed') === 'true';
      const rows = tasks[w].filter((t) => Number(t.date_updated) > since && (closed || t.status.type !== 'closed')).sort((a, b) => Number(a.date_updated) - Number(b.date_updated));
      const page = Number(req.query.get('page') || 0);
      const slice = rows.slice(page * 100, page * 100 + 100);
      return { json: { tasks: slice, last_page: page * 100 + 100 >= rows.length } };
    }
    return error(404, 'Route not found', 'APP_001');
  };

  return {
    token: TOKEN,
    handler,
    reset: build,
    // 3 new tasks in the first workspace, 2 closed in the second.
    advance: () => {
      const now = Date.now() - 300000;
      for (let k = 1; k <= 3; k += 1) tasks[0].push(task(0, 260 + k, now + k * 1000));
      for (const k of [1, 2]) Object.assign(tasks[1][k], { status: { status: 'complete', color: '#6bc950', type: 'closed', orderindex: 2 }, date_closed: ms(now), date_done: ms(now), date_updated: ms(now + 10000 + k) });
    },
  };
};

module.exports = { createClickupApi };
