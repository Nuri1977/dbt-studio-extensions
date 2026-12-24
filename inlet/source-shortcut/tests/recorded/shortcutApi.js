'use strict';
// Recorded Shortcut REST API (v3) for the tests, written by hand from
// Shortcut's own API reference (developer.shortcut.com/api/rest/v3), in the
// shape it documents. NOT captured from a real workspace: every record here
// is sample data made up for the tests.
//
// https://api.app.shortcut.com/api/v3, signed in with the Shortcut-Token
// header; a missing or unknown token is a 401 { message }. GET /member is the
// token's member and workspace. Stories come from GET /search/stories
// (query in Shortcut's search syntax, page_size up to 25, detail=full);
// the answer is { data, next, total } and next is the path of the next page
// (with a next token), null on the last page. Epics, iterations, workflows,
// labels and members are plain lists. One 429 on the way.

const ORIGIN = 'https://api.app.shortcut.com';
const TOKEN = 'recorded-shortcut-token-0000-000000000001';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString();
const uuid = (k) => `5f1a2b3c-0000-4000-8000-${String(k).padStart(12, '0')}`;

const createShortcutApi = () => {
  let data;
  let calls = 0;
  // Story k was updated 2 hours after story k-1, from 10 days before the start
  // date: 120 of 230 are older than 2025-01-01.
  const story = (k, at = T0 - 10 * DAY + k * 2 * HOUR) => ({
    entity_type: 'story',
    id: 1000 + k,
    name: `Checkout step ${k} shows the wrong total`,
    story_type: ['feature', 'bug', 'chore'][k % 3],
    workflow_id: 500000001,
    workflow_state_id: 500000010 + (k % 4),
    epic_id: k % 5 ? 2000 + (k % 15) : null,
    iteration_id: k % 4 ? 3000 + (k % 10) : null,
    group_id: uuid(900 + (k % 2)),
    requested_by_id: uuid(k % 12),
    owner_ids: k % 3 ? [uuid(k % 12)] : [],
    labels: k % 2 ? [{ entity_type: 'label', id: 4000 + (k % 8), name: `label-${k % 8}` }] : [],
    estimate: k % 6 ? 1 + (k % 5) : null,
    started: k % 4 !== 0,
    completed: k % 4 === 3,
    blocked: k % 13 === 0,
    blocker: false,
    archived: k % 29 === 0,
    deadline: k % 10 === 0 ? iso(T0 + 30 * DAY) : null,
    started_at: k % 4 ? iso(at - DAY) : null,
    completed_at: k % 4 === 3 ? iso(at) : null,
    moved_at: iso(at),
    created_at: iso(at - 5 * DAY),
    updated_at: iso(at),
    app_url: `https://app.shortcut.com/acme/story/${1000 + k}`,
    description: `Steps to reproduce ${k}`,
  });

  const build = () => {
    data = {
      stories: Array.from({ length: 230 }, (_, k) => story(k)),
      epics: Array.from({ length: 15 }, (_, k) => ({
        entity_type: 'epic', id: 2000 + k, name: `Epic ${k}`, state: ['to do', 'in progress', 'done'][k % 3], epic_state_id: 500000100 + (k % 3), group_id: uuid(900), owner_ids: [uuid(k % 12)], archived: k === 14, started: k % 3 > 0, completed: k % 3 === 2, deadline: null,
        stats: { num_stories_total: 10 + k, num_stories_done: k, num_points: 20 + k }, created_at: iso(T0 - 60 * DAY), updated_at: iso(T0 + k * DAY), app_url: `https://app.shortcut.com/acme/epic/${2000 + k}`,
      })),
      iterations: Array.from({ length: 10 }, (_, k) => ({
        entity_type: 'iteration', id: 3000 + k, name: `Sprint ${k + 1}`, status: k < 7 ? 'done' : k === 7 ? 'started' : 'unstarted', start_date: iso(T0 + k * 14 * DAY).slice(0, 10), end_date: iso(T0 + (k * 14 + 13) * DAY).slice(0, 10), group_ids: [uuid(900)],
        stats: { num_stories_done: 8 + k, num_points_done: 16 + k }, created_at: iso(T0 - DAY), updated_at: iso(T0 + k * DAY), app_url: `https://app.shortcut.com/acme/iteration/${3000 + k}`,
      })),
      workflows: [
        { entity_type: 'workflow', id: 500000001, name: 'Engineering', description: 'Default workflow', team_id: 1, default_state_id: 500000010, states: [{ id: 500000010, name: 'Unstarted', type: 'unstarted', position: 1 }, { id: 500000011, name: 'In Development', type: 'started', position: 2 }, { id: 500000012, name: 'Ready for Review', type: 'started', position: 3 }, { id: 500000013, name: 'Completed', type: 'done', position: 4 }], created_at: iso(T0 - 400 * DAY), updated_at: iso(T0 - 4 * DAY) },
        { entity_type: 'workflow', id: 500000002, name: 'Design', description: '', team_id: 2, default_state_id: 500000020, states: [{ id: 500000020, name: 'Backlog', type: 'unstarted', position: 1 }], created_at: iso(T0 - 200 * DAY), updated_at: iso(T0 - 9 * DAY) },
      ],
      labels: Array.from({ length: 8 }, (_, k) => ({ entity_type: 'label', id: 4000 + k, name: `label-${k}`, color: '#49a940', archived: k === 7, created_at: iso(T0 - 90 * DAY), updated_at: iso(T0 - k * DAY) })),
      members: Array.from({ length: 12 }, (_, k) => ({
        entity_type: 'member', id: uuid(k), role: k === 0 ? 'owner' : k < 3 ? 'admin' : 'member', state: 'full', disabled: k === 11, group_ids: [uuid(900 + (k % 2))],
        profile: { entity_type: 'profile', name: `Member ${k}`, mention_name: `member${k}`, email_address: `member${k}@example.com`, deactivated: k === 11 }, created_at: iso(T0 - 300 * DAY), updated_at: iso(T0 - k * DAY),
      })),
    };
  };
  build();

  // "updated:YYYY-MM-DD..*" (day granularity, like Shortcut's search).
  const searchStories = (req) => {
    const q = req.query.get('query') || '';
    const m = /^updated:(\d{4}-\d{2}-\d{2})\.\.\*$/.exec(q);
    if (!m) return { status: 400, json: { message: `Unsupported query: ${q}` } };
    const size = Number(req.query.get('page_size') || 25);
    if (!(size >= 1 && size <= 25)) return { status: 400, json: { message: 'page_size must be 1 to 25' } };
    const since = Date.parse(`${m[1]}T00:00:00Z`);
    const rows = data.stories.filter((s) => Date.parse(s.updated_at) >= since).sort((a, b) => a.id - b.id);
    const offset = Number(req.query.get('next') || 0);
    const page = rows.slice(offset, offset + size);
    const more = offset + size < rows.length;
    const next = more ? `/api/v3/search/stories?${new URLSearchParams({ query: q, page_size: String(size), detail: req.query.get('detail') || 'slim', next: String(offset + size) })}` : null;
    return { json: { data: page, next, total: rows.length } };
  };

  const handler = (req) => {
    if (req.headers['shortcut-token'] !== TOKEN) return { status: 401, json: { message: 'Unauthorized' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Rate limit exceeded' } };
    const p = req.path.replace(/\/+$/, '');
    if (p === '/api/v3/member') return { json: { id: uuid(0), mention_name: 'member0', name: 'Member 0', workspace2: { url_slug: 'acme', estimate_scale: [1, 2, 3, 5, 8] } } };
    if (p === '/api/v3/search/stories') return searchStories(req);
    const lists = { '/api/v3/epics': 'epics', '/api/v3/iterations': 'iterations', '/api/v3/workflows': 'workflows', '/api/v3/labels': 'labels', '/api/v3/members': 'members' };
    if (lists[p]) return { json: data[lists[p]] };
    return { status: 404, json: { message: 'Resource not found' } };
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    data: () => data,
    // Three new stories and story 200 moved to done, a new label and member.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 3; k += 1) data.stories.push(story(230 + k, now - (3 - k) * 60000));
      Object.assign(data.stories[200], { completed: true, completed_at: iso(now - 30000), updated_at: iso(now - 30000), workflow_state_id: 500000013 });
      data.labels.push({ entity_type: 'label', id: 4008, name: 'label-8', color: '#e75569', archived: false, created_at: iso(now), updated_at: iso(now) });
      data.members.push({ ...data.members[3], id: uuid(12), profile: { ...data.members[3].profile, name: 'Member 12', mention_name: 'member12', email_address: 'member12@example.com' } });
    },
  };
};

module.exports = { createShortcutApi, ORIGIN };
