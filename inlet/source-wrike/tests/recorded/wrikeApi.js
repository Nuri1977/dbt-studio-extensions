'use strict';
// Recorded Wrike REST API v4 for the tests, written by hand in the shape of
// Wrike's own API reference (developers.wrike.com); NOT captured from a real
// account.
//
// https://<host>/api/v4, where the host is the account's data center
// (www.wrike.com, app-eu.wrike.com, app-us2.wrike.com); this account lives on
// app-eu.wrike.com, and www.wrike.com refuses its token with 401, as Wrike
// does for a token used on the wrong data center. Signed in with
// "Authorization: Bearer <permanent access token>". Answers are
// { kind, data } (plus nextPageToken and responseSize on paged lists);
// errors { error, errorDescription }. Times are yyyy-MM-ddTHH:mm:ssZ (no
// milliseconds), and filters such as updatedDate take a JSON object
// {"start":"...","end":"..."} in that format (anything else is refused with
// 400 invalid_parameter). Tasks, folders (with a filter) and time logs page
// with pageSize (at most 1000) and nextPageToken; a token is only good with
// the same filters and fields it was made for. Optional task fields come
// only when asked for in fields; subtasks only with subTasks=true; archived
// spaces only with withArchived=true. Comments take a createdDate range of
// at most 7 days (the last 7 days without one) and answer at most `limit`
// (1000) comments. One 429 on the way.

const ORIGIN = 'https://app-eu.wrike.com';
const WRONG_ORIGIN = 'https://www.wrike.com';
const TOKEN = 'recorded-wrike-permanent-token';
const ACCOUNT = 'IEAAATST';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

const ts = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
const pad = (k, n) => String(k).padStart(n, '0');
const fail = (status, error, errorDescription) => ({ status, json: { error, errorDescription } });
const userId = (k) => `KUAA${pad(k, 4)}`;
const folderId = (k) => `IEAAATSTI4${pad(k, 6)}`;
const taskId = (k) => `IEAAATSTKQ${pad(k, 6)}`;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const TASK_OPTIONAL = ['responsibleIds', 'authorIds', 'followerIds', 'sharedIds', 'parentIds', 'superParentIds', 'superTaskIds', 'subTaskIds', 'dependencyIds', 'briefDescription', 'description', 'customFields', 'metadata', 'hasAttachments', 'attachmentCount', 'recurrent', 'billingType', 'customItemTypeId', 'effortAllocation', 'responsiblePlaceholderIds', 'workScheduleId'];

const COUNTS = { contacts: 12, folders: 14, projects: 6, tasks: 2300, timelogs: 1100, comments: 1800 };

const createWrikeApi = () => {
  let data;
  let calls = 0;

  const contact = (k) => ({
    id: userId(k),
    firstName: `Person${k}`,
    lastName: `Tester${k}`,
    type: 'Person',
    profiles: [{ accountId: ACCOUNT, email: `person${k}@example.com`, role: k % 5 === 4 ? 'Collaborator' : 'User', external: k === 7, admin: k === 0, owner: k === 0, active: k !== 9 }],
    avatarUrl: `https://www.wrike.com/avatars/${userId(k)}.png`,
    timezone: k % 2 ? 'Europe/Skopje' : 'America/New_York',
    locale: 'en',
    deleted: k === 9,
    title: k % 3 ? 'Engineer' : 'Manager',
    companyName: 'Rosetta Test',
    phone: k % 4 ? '' : `+1 555 01${pad(k, 2)}`,
    location: k % 2 ? 'Skopje' : 'New York',
    primaryEmail: `person${k}@example.com`,
    ...(k === 0 ? { me: true } : {}),
  });

  const folder = (k, project) => {
    const created = T0 - (200 - k) * DAY;
    const out = {
      id: folderId(k),
      accountId: ACCOUNT,
      title: project ? `Project ${k}` : `Folder ${k}`,
      createdDate: ts(created),
      updatedDate: ts(created + 10 * DAY),
      description: '',
      sharedIds: [userId(0), userId(1)],
      parentIds: [folderId(k < 3 ? 900 : k % 3)],
      childIds: k % 4 === 0 ? [folderId(k + 100)] : [],
      superParentIds: [],
      scope: 'WsFolder',
      space: false,
      permalink: `https://www.wrike.com/open.htm?id=${100000 + k}`,
      workflowId: 'IEAAATSTK77ZZZZZ',
      color: k % 2 ? 'Blue1' : 'None',
      metadata: k === 1 ? [{ key: 'team', value: 'data' }] : [],
      customFields: [],
    };
    if (project) {
      out.project = {
        authorId: userId(k % 10),
        ownerIds: [userId(k % 10), userId((k + 1) % 10)],
        status: ['Green', 'Yellow', 'Red', 'Completed', 'OnHold', 'Custom'][k % 6],
        customStatusId: k % 6 === 5 ? 'IEAAATSTJMAAAAA5' : undefined,
        startDate: '2025-02-01',
        endDate: '2025-06-30',
        createdDate: ts(created),
        completedDate: k % 6 === 3 ? ts(created + 90 * DAY) : undefined,
        contractType: k % 2 ? 'Billable' : 'NonBillable',
        finance: { budget: 10000 * (k + 1), plannedCost: 5000 * (k + 1), actualCost: 1000 * k, actualFees: 0, plannedFees: 0, currency: 'EUR' },
      };
    }
    return out;
  };

  // Every task, with every optional field; the answer drops the optional
  // fields that were not asked for.
  const task = (k, updated, extra = {}) => {
    const sub = k % 23 === 0;
    return {
      id: taskId(k),
      accountId: ACCOUNT,
      title: `Task ${k}`,
      description: `<p>Steps for task ${k}</p>`,
      briefDescription: `Steps for task ${k}`,
      parentIds: [folderId(k % 14)],
      superParentIds: [folderId(900)],
      sharedIds: [userId(0), userId(k % 10)],
      responsibleIds: k % 3 ? [userId(k % 10)] : [],
      status: ['Active', 'Active', 'Completed', 'Deferred', 'Cancelled'][k % 5],
      importance: ['High', 'Normal', 'Low'][k % 3],
      createdDate: ts(updated - 2 * DAY),
      updatedDate: ts(updated),
      completedDate: k % 5 === 2 ? ts(updated) : undefined,
      dates: k % 7 === 0 ? { type: 'Backlog' } : { type: 'Planned', duration: 960, start: '2025-03-03T09:00:00', due: '2025-03-04T17:00:00', workOnWeekends: false },
      scope: 'WsTask',
      authorIds: [userId((k + 1) % 10)],
      customStatusId: 'IEAAATSTJMAAAAA1',
      hasAttachments: k % 11 === 0,
      attachmentCount: k % 11 === 0 ? 2 : 0,
      permalink: `https://www.wrike.com/open.htm?id=${500000 + k}`,
      priority: `0${pad(k, 6)}8000`,
      followedByMe: k % 4 === 0,
      followerIds: [userId(k % 10)],
      recurrent: false,
      superTaskIds: sub ? [taskId(k + 1)] : [],
      subTaskIds: [],
      dependencyIds: [],
      metadata: [],
      customFields: k % 10 === 0 ? [{ id: 'IEAAATSTJUAAAAA1', value: String(k) }] : [],
      billingType: k % 2 ? 'Billable' : 'NonBillable',
      effortAllocation: { mode: 'None' },
      finance: { currency: 'EUR', plannedCost: 0, actualCost: 0 },
      ...extra,
    };
  };

  const timelog = (k, updated) => ({
    id: `IEAAATSTJQ${pad(k, 6)}`,
    taskId: taskId(k % 2300),
    userId: userId(k % 10),
    categoryId: k % 3 ? 'IEAAATSTJ4AAAAA1' : undefined,
    hours: 0.5 + (k % 8) * 0.5,
    createdDate: ts(updated - HOUR),
    updatedDate: ts(updated),
    trackedDate: ts(updated - 3 * HOUR).slice(0, 10),
    comment: k % 4 ? `Work on ${k}` : '',
    finance: { currency: 'EUR', actualCost: 40 * (k % 5), actualFees: 0 },
  });

  const comment = (k, created) => ({
    id: `IEAAATSTIM${pad(k, 6)}`,
    authorId: userId(k % 10),
    text: `Comment ${k}`,
    type: 'Regular',
    createdDate: ts(created),
    updatedDate: ts(created),
    ...(k % 9 === 0 ? { folderId: folderId(k % 14) } : { taskId: taskId(k % 2300) }),
    ...(k % 5 === 1 ? { rootCommentId: `IEAAATSTIM${pad(k - 1, 6)}` } : {}),
  });

  const build = () => {
    const contacts = Array.from({ length: 10 }, (_, k) => contact(k));
    contacts.push({ id: 'KXAA0010', firstName: 'Data team', lastName: '', type: 'Group', profiles: [{ accountId: ACCOUNT, role: 'User', external: false, admin: false, owner: false, active: true }], avatarUrl: '', deleted: false, memberIds: [userId(1), userId(2), userId(3)] });
    contacts.push({ id: 'KXAA0011', firstName: 'My Team', lastName: '', type: 'Group', profiles: [{ accountId: ACCOUNT, role: 'User', external: false, admin: false, owner: false, active: true }], avatarUrl: '', deleted: false, myTeam: true, memberIds: contacts.slice(0, 9).map((c) => c.id) });
    const spaces = [
      { id: 'MQAAAAEAAAAA', title: 'Engineering', description: 'Engineering work', avatarUrl: '', accessType: 'Public', archived: false, defaultTaskWorkflowId: 'IEAAATSTK77ZZZZZ', defaultProjectWorkflowId: 'IEAAATSTK77ZZZZZ', suggestedTaskWorkflowIds: [], suggestedProjectWorkflowIds: [], guestRoleId: 'IEAAATSTND7AAAAA' },
      { id: 'MQAAAAEAAAAB', title: 'Marketing', description: '', avatarUrl: '', accessType: 'Private', archived: false, defaultTaskWorkflowId: 'IEAAATSTK77ZZZZZ', defaultProjectWorkflowId: 'IEAAATSTK77YYYYY', suggestedTaskWorkflowIds: ['IEAAATSTK77YYYYY'], suggestedProjectWorkflowIds: [] },
      { id: 'MQAAAAEAAAAC', title: 'Old space', description: 'Archived', avatarUrl: '', accessType: 'Locked', archived: true, defaultTaskWorkflowId: 'IEAAATSTK77ZZZZZ', defaultProjectWorkflowId: 'IEAAATSTK77ZZZZZ', suggestedTaskWorkflowIds: [], suggestedProjectWorkflowIds: [] },
    ];
    const folders = Array.from({ length: COUNTS.folders }, (_, k) => folder(k, false));
    const projects = Array.from({ length: COUNTS.projects }, (_, k) => folder(100 + k, true));
    const status = (id, name, group, color, standard = false) => ({ id, name, standardName: standard, color, standard, group, hidden: false });
    const workflows = [
      { id: 'IEAAATSTK77ZZZZZ', name: 'Default Workflow', standard: true, hidden: false, customStatuses: [status('IEAAATSTJMAAAAA1', 'Active', 'Active', 'Blue', true), status('IEAAATSTJMAAAAA2', 'Completed', 'Completed', 'Green', true), status('IEAAATSTJMAAAAA3', 'Deferred', 'Deferred', 'Gray', true), status('IEAAATSTJMAAAAA4', 'Cancelled', 'Cancelled', 'Gray', true)] },
      { id: 'IEAAATSTK77YYYYY', name: 'Campaigns', description: 'Marketing campaigns', standard: false, hidden: false, customStatuses: [status('IEAAATSTJMAAAAA5', 'Draft', 'Active', 'Yellow'), status('IEAAATSTJMAAAAA6', 'In review', 'Active', 'Orange'), status('IEAAATSTJMAAAAA7', 'Approved', 'Active', 'Turquoise'), status('IEAAATSTJMAAAAA8', 'Live', 'Completed', 'Green'), status('IEAAATSTJMAAAAA9', 'Paused', 'Deferred', 'Gray'), status('IEAAATSTJMAAAAB0', 'Dropped', 'Cancelled', 'Red')] },
    ];
    const customFields = ['Budget code', 'Story points', 'Client', 'Due quarter', 'Risk'].map((title, k) => ({ id: `IEAAATSTJUAAAAA${k + 1}`, accountId: ACCOUNT, title, type: ['Text', 'Numeric', 'Contacts', 'DropDown', 'Checkbox'][k], spaceId: k === 2 ? 'MQAAAAEAAAAB' : undefined, sharedIds: [], sharing: { readerIds: [], writerIds: [] }, settings: { inheritanceType: 'All', readOnly: false, ...(k === 3 ? { values: ['Q1', 'Q2', 'Q3', 'Q4'] } : {}) }, archived: false }));
    // Tasks: the first 150 last changed in 2024, then one every 6 hours from
    // January 2025.
    const tasks = Array.from({ length: COUNTS.tasks }, (_, k) => task(k, k < 150 ? T0 - (160 - k) * DAY : T0 + (k - 150) * 6 * HOUR + 15 * 60 * 1000));
    const timelogs = Array.from({ length: COUNTS.timelogs }, (_, k) => timelog(k, k < 60 ? T0 - (70 - k) * DAY : T0 + (k - 60) * 12 * HOUR + 5 * 60 * 1000));
    // Comments: one every 9 hours from December 2, 2024.
    const comments = Array.from({ length: COUNTS.comments }, (_, k) => comment(k, T0 - 30 * DAY + k * 9 * HOUR));
    data = {
      account: { id: ACCOUNT, name: 'Rosetta Test', dateFormat: 'dd/MM/yyyy', firstDayOfWeek: 'Mon', workDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], rootFolderId: folderId(900), recycleBinId: folderId(901), createdDate: '2023-04-01T10:00:00Z', subscription: { type: 'Business', paid: true, userLimit: 25, suspended: false }, metadata: [], customFields: [], joinedDate: '2023-04-01T10:00:00Z' },
      contacts,
      spaces,
      folders,
      projects,
      workflows,
      customFields,
      tasks,
      timelogs,
      comments,
    };
  };
  build();

  const range = (req, name) => {
    const raw = req.query.get(name);
    if (raw === null) return { range: null };
    let value;
    try {
      value = JSON.parse(raw);
    } catch (e) {
      return { error: fail(400, 'invalid_parameter', `Parameter '${name}' value is invalid`) };
    }
    if (!value || typeof value !== 'object' || (value.start === undefined && value.end === undefined)) return { error: fail(400, 'invalid_parameter', `Parameter '${name}' value is invalid`) };
    for (const k of ['start', 'end']) if (value[k] !== undefined && !INSTANT.test(value[k])) return { error: fail(400, 'invalid_parameter', `Parameter '${name}' value is invalid: ${k} must be yyyy-MM-dd'T'HH:mm:ss'Z'`) };
    return { range: { start: value.start ? Date.parse(value.start) : -Infinity, end: value.end ? Date.parse(value.end) : Infinity } };
  };

  const fieldsOf = (req, allowed) => {
    const raw = req.query.get('fields');
    if (raw === null) return { fields: [] };
    let list;
    try {
      list = JSON.parse(raw);
    } catch (e) {
      return { error: fail(400, 'invalid_parameter', "Parameter 'fields' value is invalid") };
    }
    const bad = (Array.isArray(list) ? list : [null]).find((f) => !allowed.includes(f));
    if (bad !== undefined) return { error: fail(400, 'invalid_parameter', `Parameter 'fields' value is invalid: ${bad}`) };
    return { fields: list };
  };

  // pageSize and nextPageToken: a token holds the offset and the request it
  // was made for (every parameter but the two paging ones).
  const paged = (req, kind, rows) => {
    const q = new URLSearchParams(req.query);
    q.delete('nextPageToken');
    q.delete('pageSize');
    q.sort();
    const signature = q.toString();
    const raw = req.query.get('nextPageToken');
    let offset = 0;
    let size = req.query.has('pageSize') ? Number(req.query.get('pageSize')) : null;
    if (raw) {
      let token;
      try {
        token = JSON.parse(Buffer.from(raw, 'base64url').toString());
      } catch (e) {
        return fail(400, 'invalid_parameter', "Parameter 'nextPageToken' value is invalid");
      }
      if (token.s !== signature) return fail(400, 'invalid_parameter', "Parameter 'nextPageToken' does not match the other parameters; repeat them as in the first request");
      offset = token.o;
      size = size || token.n;
    }
    if (size !== null && !(Number.isInteger(size) && size >= 1 && size <= 1000)) return fail(400, 'invalid_parameter', "Parameter 'pageSize' value is invalid: at most 1000");
    if (size === null) return { json: { kind, responseSize: rows.length, data: rows } };
    const out = { kind, responseSize: rows.length, data: rows.slice(offset, offset + size) };
    if (offset + size < rows.length) out.nextPageToken = Buffer.from(JSON.stringify({ o: offset + size, n: size, s: signature, r: Math.random().toString(36).slice(2, 8) })).toString('base64url');
    return { json: out };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'not_authorized', 'Access token is unknown or invalid');
    calls += 1;
    if (calls === 4) return fail(429, 'too_many_requests', 'IP or access token exceeded limit: 400 requests per minute');
    if (req.method !== 'GET') return fail(400, 'invalid_request', 'Method not supported');
    const p = req.path.replace(/^\/api\/v4/, '');
    if (p === '/account') {
      const f = fieldsOf(req, ['metadata', 'customFields', 'subscription']);
      if (f.error) return f.error;
      const { subscription, metadata, customFields, ...rest } = data.account;
      return { json: { kind: 'accounts', data: [{ ...rest, ...(f.fields.includes('subscription') ? { subscription } : {}), ...(f.fields.includes('metadata') ? { metadata } : {}), ...(f.fields.includes('customFields') ? { customFields } : {}) }] } };
    }
    if (p === '/contacts') {
      const rows = req.query.get('me') === 'true' ? data.contacts.filter((c) => c.me) : data.contacts;
      return { json: { kind: 'contacts', data: rows } };
    }
    if (p === '/spaces') return { json: { kind: 'spaces', data: req.query.get('withArchived') === 'true' ? data.spaces : data.spaces.filter((s) => !s.archived) } };
    if (p === '/folders') {
      const f = fieldsOf(req, ['superParentIds', 'metadata', 'customItemTypeId', 'customFields', 'customColumnIds', 'contractType', 'description', 'attachmentCount', 'hasAttachments', 'briefDescription', 'space']);
      if (f.error) return f.error;
      const project = req.query.get('project');
      if (project === null) {
        // The folder tree: no paging, few fields.
        const tree = [...data.folders, ...data.projects].map((x) => ({ id: x.id, title: x.title, childIds: x.childIds, scope: x.scope, ...(x.project ? { project: x.project } : {}) }));
        return { json: { kind: 'folderTree', data: tree } };
      }
      const rows = (project === 'true' ? data.projects : data.folders).map((x) => {
        const { metadata, customFields, superParentIds, ...rest } = x;
        return { ...rest, ...(f.fields.includes('metadata') ? { metadata } : {}), ...(f.fields.includes('customFields') ? { customFields } : {}), ...(f.fields.includes('superParentIds') ? { superParentIds } : {}) };
      });
      return paged(req, 'folders', rows);
    }
    if (p === '/tasks') {
      const f = fieldsOf(req, TASK_OPTIONAL);
      if (f.error) return f.error;
      const r = range(req, 'updatedDate');
      if (r.error) return r.error;
      let rows = data.tasks.filter((t) => req.query.get('subTasks') === 'true' || t.superTaskIds.length === 0);
      if (r.range) rows = rows.filter((t) => Date.parse(t.updatedDate) >= r.range.start && Date.parse(t.updatedDate) <= r.range.end);
      const sortField = req.query.get('sortField');
      if (sortField && !['UpdatedDate', 'CreatedDate', 'Title', 'Status', 'Importance', 'DueDate', 'CompletedDate', 'LastAccessDate', 'StartFinishInterval'].includes(sortField)) return fail(400, 'invalid_parameter', "Parameter 'sortField' value is invalid");
      if (sortField === 'UpdatedDate') {
        rows = rows.slice().sort((a, b) => a.updatedDate.localeCompare(b.updatedDate) || a.id.localeCompare(b.id));
        if (req.query.get('sortOrder') === 'Desc') rows.reverse();
      }
      rows = rows.map((t) => Object.fromEntries(Object.entries(t).filter(([k]) => !TASK_OPTIONAL.includes(k) || f.fields.includes(k))));
      return paged(req, 'tasks', rows);
    }
    if (p === '/timelogs') {
      const r = range(req, 'updatedDate');
      if (r.error) return r.error;
      let rows = data.timelogs;
      if (r.range) rows = rows.filter((t) => Date.parse(t.updatedDate) >= r.range.start && Date.parse(t.updatedDate) <= r.range.end);
      return paged(req, 'timelogs', rows);
    }
    if (p === '/comments') {
      const r = range(req, 'createdDate');
      if (r.error) return r.error;
      let { start, end } = r.range || {};
      if (!r.range) {
        end = Date.now();
        start = end - 7 * DAY;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || end - start > 7 * DAY) return fail(400, 'invalid_parameter', "Parameter 'createdDate' value is invalid: the range must be 7 days or less");
      const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 1000;
      const plain = req.query.get('plainText') === 'true';
      const f = fieldsOf(req, ['type']);
      if (f.error) return f.error;
      const rows = data.comments
        .filter((c) => Date.parse(c.createdDate) >= start && Date.parse(c.createdDate) <= end)
        .slice(0, limit)
        .map((c) => {
          const { type, ...rest } = c;
          return { ...rest, text: plain ? c.text : `<p>${c.text}</p>`, ...(f.fields.includes('type') ? { type } : {}) };
        });
      return { json: { kind: 'comments', data: rows } };
    }
    if (p === '/workflows') return { json: { kind: 'workflows', data: data.workflows } };
    if (p === '/customfields') return { json: { kind: 'customfields', data: data.customFields } };
    return fail(404, 'method_not_found', 'Method not found');
  };

  // The www.wrike.com data center does not know this account's token.
  const wrongHandler = () => fail(401, 'not_authorized', 'Access token is unknown or invalid');

  return {
    token: TOKEN,
    handler,
    wrongHandler,
    reset: build,
    data: () => data,
    // Three new tasks and two changed (one of them last changed in 2024);
    // two new time logs and one changed; four new comments; a new contact,
    // a new folder, a new custom field and a project put on hold.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 3; k += 1) data.tasks.push(task(COUNTS.tasks + k, now - (3 - k) * HOUR));
      Object.assign(data.tasks[5], { status: 'Completed', completedDate: ts(now - 40 * 60 * 1000), updatedDate: ts(now - 40 * 60 * 1000) });
      Object.assign(data.tasks[400], { status: 'Completed', completedDate: ts(now - 30 * 60 * 1000), updatedDate: ts(now - 30 * 60 * 1000), title: 'Task 400 (done)' });
      data.timelogs.push(timelog(COUNTS.timelogs, now - 2 * HOUR), timelog(COUNTS.timelogs + 1, now - HOUR));
      Object.assign(data.timelogs[100], { hours: 7.5, updatedDate: ts(now - 20 * 60 * 1000) });
      for (let k = 0; k < 4; k += 1) data.comments.push(comment(COUNTS.comments + k, now - (4 - k) * HOUR));
      data.contacts.push(contact(10));
      data.folders.push(folder(COUNTS.folders, false));
      data.projects[2].project.status = 'OnHold';
      data.customFields.push({ id: 'IEAAATSTJUAAAAA6', accountId: ACCOUNT, title: 'Region', type: 'Text', sharedIds: [], sharing: { readerIds: [], writerIds: [] }, settings: { inheritanceType: 'All', readOnly: false }, archived: false });
    },
  };
};

module.exports = { createWrikeApi, ORIGIN, WRONG_ORIGIN, T0 };
