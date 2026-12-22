'use strict';
// Recorded GitLab REST API (api/v4) for the tests: two groups (one with a
// subgroup), five projects (one archived, one with CI/CD switched off and an
// empty repository, one only shared with the group, one personal), with
// issues, merge requests, pipelines, commits, releases, milestones and
// members in the shape of GitLab's API reference. Served the way the
// endpoints answer: plain JSON lists, offset pages (page, per_page at most
// 100) with x-page, x-next-page, x-total, x-total-pages and a Link header,
// projects and IDs as URL-encoded paths, membership, include_subgroups and
// with_shared, updated_after (on or after) with order_by and sort, since on
// commits, 403 for a feature that is off and 404 for an empty repository,
// the token in PRIVATE-TOKEN (or a Bearer header), a refused token as
// GitLab's JSON 401, and one 429 "Retry later". Not captured from a real
// account.

const TOKEN = 'recorded-gitlab-token';
const HOST = 'https://gitlab.com';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const MIN = 60000;
const HOUR = 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();
const hex = (n, len = 40) => n.toString(16).padStart(len, '0');

const USERS = [1, 2, 3, 4, 5, 6, 7].map((id) => ({ id, username: `dev${id}`, name: `Developer ${id}`, state: 'active', locked: false, avatar_url: `${HOST}/uploads/-/system/user/avatar/${id}/avatar.png`, web_url: `${HOST}/dev${id}` }));
const user = (k) => USERS[k % USERS.length];

const GROUPS = [
  { id: 10, name: 'Rosetta', path: 'rosetta', full_name: 'Rosetta', full_path: 'rosetta', description: 'Rosetta Labs', visibility: 'private', parent_id: null, created_at: iso(T0 - 400 * 24 * HOUR), web_url: `${HOST}/groups/rosetta` },
  { id: 11, name: 'Data', path: 'data', full_name: 'Rosetta / Data', full_path: 'rosetta/data', description: '', visibility: 'private', parent_id: 10, created_at: iso(T0 - 300 * 24 * HOUR), web_url: `${HOST}/groups/rosetta/data` },
  { id: 20, name: 'Other team', path: 'other-team', full_name: 'Other team', full_path: 'other-team', description: '', visibility: 'internal', parent_id: null, created_at: iso(T0 - 200 * 24 * HOUR), web_url: `${HOST}/groups/other-team` },
];

// id, namespace, path, counts: issues (old), merge requests, pipelines, commits (old), releases, milestones, members
const PROJECTS = [
  { id: 101, ns: 10, path: 'studio', issues: [260, 5], mrs: 120, pipelines: 150, commits: [230, 10], releases: 8, milestones: 5, members: 6 },
  { id: 102, ns: 10, path: 'docs', issues: [40, 0], mrs: 10, pipelines: 0, commits: [0, 0], releases: 0, milestones: 2, members: 4, builds: 'disabled', empty: true },
  { id: 103, ns: 11, path: 'warehouse', issues: [15, 5], mrs: 6, pipelines: 20, commits: [40, 0], releases: 0, milestones: 1, members: 4, archived: true },
  { id: 201, ns: 20, path: 'infra', issues: [25, 0], mrs: 14, pipelines: 30, commits: [60, 0], releases: 3, milestones: 2, members: 3 },
  { id: 202, ns: 20, path: 'shared-lib', issues: [4, 0], mrs: 2, pipelines: 2, commits: [3, 0], releases: 0, milestones: 0, members: 2, sharedWith: 10 },
  { id: 301, ns: null, path: 'sandbox', issues: [3, 0], mrs: 0, pipelines: 0, commits: [2, 0], releases: 0, milestones: 0, members: 1 },
];

const fullPath = (p) => (p.ns === null ? `dev1/${p.path}` : `${GROUPS.find((g) => g.id === p.ns).full_path}/${p.path}`);

const createGitlabApi = () => {
  let data;
  let calls = 0;

  const issue = (p, k, at) => {
    const closed = k % 4 === 0;
    return { id: p.id * 10000 + k, iid: k, project_id: p.id, title: `Issue ${k} in ${p.path}`, description: k % 3 ? `Steps to see issue ${k}.` : null, state: closed ? 'closed' : 'opened', created_at: iso(at - 2 * HOUR), updated_at: iso(at), closed_at: closed ? iso(at) : null, closed_by: closed ? user(k + 1) : null, labels: k % 5 ? ['bug'] : ['bug', 'priority::high'], milestone: k % 6 ? null : { id: p.id * 100 + 1, iid: 1, project_id: p.id, title: 'v1.0', state: 'active' }, assignees: k % 2 ? [user(k)] : [], author: user(k + 2), type: 'ISSUE', issue_type: 'issue', user_notes_count: k % 9, merge_requests_count: 0, upvotes: k % 3, downvotes: 0, due_date: k % 7 ? null : '2025-12-31', confidential: k % 50 === 0, discussion_locked: null, web_url: `${HOST}/${fullPath(p)}/-/issues/${k}`, time_stats: { time_estimate: (k % 4) * 3600, total_time_spent: (k % 3) * 1800, human_time_estimate: null, human_total_time_spent: null }, task_completion_status: { count: 0, completed_count: 0 }, weight: k % 4 ? null : 3, references: { short: `#${k}`, relative: `#${k}`, full: `${fullPath(p)}#${k}` }, severity: 'UNKNOWN' };
  };
  const mr = (p, k, at) => {
    const state = ['merged', 'opened', 'merged', 'closed'][k % 4];
    return { id: p.id * 20000 + k, iid: k, project_id: p.id, title: `${k % 10 ? '' : 'Draft: '}Change ${k}`, description: `Changes for ${k}.`, state, created_at: iso(at - 5 * HOUR), updated_at: iso(at), merged_at: state === 'merged' ? iso(at) : null, closed_at: state === 'closed' ? iso(at) : null, merge_user: state === 'merged' ? user(k + 3) : null, merged_by: state === 'merged' ? user(k + 3) : null, closed_by: state === 'closed' ? user(k) : null, target_branch: 'main', source_branch: `feature-${k}`, user_notes_count: k % 6, upvotes: k % 2, downvotes: 0, author: user(k), assignees: [user(k)], assignee: user(k), reviewers: k % 3 ? [user(k + 1)] : [], source_project_id: p.id, target_project_id: p.id, labels: k % 4 ? [] : ['backend'], draft: k % 10 === 0, work_in_progress: k % 10 === 0, milestone: null, merge_when_pipeline_succeeds: false, merge_status: 'can_be_merged', detailed_merge_status: state === 'opened' ? 'mergeable' : 'not_open', sha: hex(p.id * 1000 + k), merge_commit_sha: state === 'merged' ? hex(p.id * 1000 + k + 500000) : null, squash_commit_sha: null, discussion_locked: null, should_remove_source_branch: null, force_remove_source_branch: true, reference: `!${k}`, references: { short: `!${k}`, relative: `!${k}`, full: `${fullPath(p)}!${k}` }, web_url: `${HOST}/${fullPath(p)}/-/merge_requests/${k}`, time_stats: { time_estimate: 0, total_time_spent: 0 }, squash: false, has_conflicts: false, blocking_discussions_resolved: true };
  };
  const pipeline = (p, k, at) => ({ id: p.id * 100000 + k, iid: k, project_id: p.id, sha: hex(p.id * 3000 + k), ref: k % 5 ? 'main' : `feature-${k}`, status: ['success', 'success', 'failed', 'success', 'canceled', 'skipped'][k % 6], source: k % 3 ? 'push' : 'merge_request_event', created_at: iso(at - 20 * MIN), updated_at: iso(at), web_url: `${HOST}/${fullPath(p)}/-/pipelines/${p.id * 100000 + k}`, name: k % 7 ? null : 'Nightly' });
  const commit = (p, k, at) => {
    const sha = hex(p.id * 7000 + k);
    return { id: sha, short_id: sha.slice(0, 8), created_at: iso(at), parent_ids: k ? [hex(p.id * 7000 + k - 1)] : [], title: `Commit ${k} on ${p.path}`, message: `Commit ${k} on ${p.path}\n\nMore detail.\n`, author_name: user(k).name, author_email: `${user(k).username}@example.com`, authored_date: iso(at - 3 * MIN), committer_name: user(k).name, committer_email: `${user(k).username}@example.com`, committed_date: iso(at), trailers: {}, extended_trailers: {}, web_url: `${HOST}/${fullPath(p)}/-/commit/${sha}` };
  };
  const release = (p, k, at) => ({ tag_name: `v1.${k}.0`, description: `Release notes for 1.${k}.`, name: `Version 1.${k}`, created_at: iso(at), released_at: iso(at), upcoming_release: false, author: user(k), commit: { id: hex(p.id * 7000 + k * 10), short_id: hex(p.id * 7000 + k * 10).slice(0, 8), title: 'Release' }, milestones: k % 2 ? [{ id: p.id * 100 + 1, title: 'v1.0' }] : [], commit_path: `/${fullPath(p)}/-/commit/${hex(p.id * 7000 + k * 10)}`, tag_path: `/${fullPath(p)}/-/tags/v1.${k}.0`, assets: { count: 4, sources: [{ format: 'zip', url: `${HOST}/${fullPath(p)}/-/archive/v1.${k}.0/${p.path}-v1.${k}.0.zip` }], links: [] }, evidences: [], _links: { self: `${HOST}/${fullPath(p)}/-/releases/v1.${k}.0`, edit_url: `${HOST}/${fullPath(p)}/-/releases/v1.${k}.0/edit` } });
  const milestone = (p, k) => ({ id: p.id * 100 + k, iid: k, project_id: p.id, title: `v1.${k - 1}`, description: '', state: k % 3 ? 'active' : 'closed', created_at: iso(T0 - 30 * 24 * HOUR + k * HOUR), updated_at: iso(T0 + k * 24 * HOUR), due_date: `2025-0${k}-28`, start_date: `2025-0${k}-01`, expired: k < 3, web_url: `${HOST}/${fullPath(p)}/-/milestones/${k}` });
  const member = (p, k) => ({ ...USERS[k], access_level: [50, 40, 30, 30, 20, 10, 30][k], created_at: iso(T0 - (100 - k) * 24 * HOUR), created_by: USERS[0], expires_at: k === 4 ? '2026-06-30' : null, group_saml_identity: null, membership_state: 'active' });

  // Items spread over time: `old` of them before 2025, the rest from 1 January.
  const spread = (n, old, step, offset, make, p) => Array.from({ length: n }, (_, j) => make(p, j + 1, T0 + (j - old) * step + offset));

  const build = () => {
    data = PROJECTS.map((def, i) => {
      const ns = def.ns === null ? { id: 1, name: 'dev1', path: 'dev1', kind: 'user', full_path: 'dev1' } : (({ id, name, path, full_path: fp }) => ({ id, name, path, kind: 'group', full_path: fp }))(GROUPS.find((g) => g.id === def.ns));
      const project = { id: def.id, description: `The ${def.path} project`, name: def.path[0].toUpperCase() + def.path.slice(1), name_with_namespace: `${ns.name} / ${def.path}`, path: def.path, path_with_namespace: fullPath(def), created_at: iso(T0 - (300 - i) * 24 * HOUR), updated_at: iso(T0 + i * HOUR), default_branch: def.empty ? null : 'main', tag_list: [], topics: i % 2 ? ['data'] : [], ssh_url_to_repo: `git@gitlab.com:${fullPath(def)}.git`, http_url_to_repo: `${HOST}/${fullPath(def)}.git`, web_url: `${HOST}/${fullPath(def)}`, readme_url: null, forks_count: i, star_count: 10 - i, last_activity_at: iso(T0 + 100 * 24 * HOUR + i * HOUR), namespace: ns, visibility: 'private', archived: !!def.archived, empty_repo: !!def.empty, issues_enabled: true, merge_requests_enabled: true, issues_access_level: 'enabled', repository_access_level: 'enabled', merge_requests_access_level: 'enabled', builds_access_level: def.builds || 'enabled', releases_access_level: 'enabled', creator_id: 1, forked_from_project: i === 5 ? { id: 101 } : undefined, open_issues_count: def.issues[0], shared_with_groups: def.sharedWith ? [{ group_id: def.sharedWith, group_name: 'Rosetta', group_full_path: 'rosetta', group_access_level: 30 }] : [] };
      return {
        def,
        project,
        issues: spread(def.issues[0], def.issues[1], 6 * HOUR, 11 * MIN + def.id * 1000, issue, def),
        mrs: spread(def.mrs, 0, 9 * HOUR, 13 * MIN + def.id * 1000, mr, def),
        pipelines: spread(def.pipelines, 0, 5 * HOUR, 17 * MIN + def.id * 1000, pipeline, def),
        commits: spread(def.commits[0], def.commits[1], 4 * HOUR, 19 * MIN + def.id * 1000, commit, def),
        releases: spread(def.releases, 0, 20 * 24 * HOUR, 23 * MIN, release, def),
        milestones: Array.from({ length: def.milestones }, (_, k) => milestone(def, k + 1)),
        members: Array.from({ length: def.members }, (_, k) => member(def, k)),
      };
    });
  };
  build();

  const page = (req, rows) => {
    const q = req.query;
    const perPage = Math.min(Math.max(Number(q.get('per_page') || 20), 1), 100);
    const n = Math.max(Number(q.get('page') || 1), 1);
    const pages = Math.max(Math.ceil(rows.length / perPage), 1);
    const link = (k, rel) => {
      const u = new URL(`${HOST}${req.path}`);
      for (const [key, v] of q) u.searchParams.set(key, v);
      u.searchParams.set('page', String(k));
      u.searchParams.set('per_page', String(perPage));
      return `<${u.toString()}>; rel="${rel}"`;
    };
    const links = [...(n > 1 ? [link(n - 1, 'prev')] : []), ...(n < pages ? [link(n + 1, 'next')] : []), link(1, 'first'), link(pages, 'last')];
    return { headers: { 'x-page': String(n), 'x-per-page': String(perPage), 'x-next-page': n < pages ? String(n + 1) : '', 'x-prev-page': n > 1 ? String(n - 1) : '', 'x-total': String(rows.length), 'x-total-pages': String(pages), link: links.join(', ') }, json: rows.slice((n - 1) * perPage, n * perPage) };
  };
  const sortBy = (req, rows, allowed, dflt, dfltSort = 'desc') => {
    const by = req.query.get('order_by') || dflt;
    if (!allowed.includes(by)) return { error: { status: 400, json: { error: 'order_by does not have a valid value' } } };
    const dir = (req.query.get('sort') || dfltSort) === 'asc' ? 1 : -1;
    return { rows: rows.slice().sort((a, b) => (a[by] < b[by] ? -dir : a[by] > b[by] ? dir : (a.id - b.id) * dir)) };
  };
  const since = (req, rows, param, field) => {
    const v = req.query.get(param);
    if (!v) return rows;
    const t = Date.parse(v);
    if (!Number.isFinite(t)) return null;
    return rows.filter((r) => Date.parse(r[field]) >= t);
  };
  const forbidden = { status: 403, json: { message: '403 Forbidden' } };
  const notFound = (what) => ({ status: 404, json: { message: `404 ${what} Not Found` } });

  const handler = (req) => {
    const auth = req.headers['private-token'] || (req.headers.authorization || '').replace(/^Bearer /, '');
    if (auth !== TOKEN) return { status: 401, json: { message: '401 Unauthorized' } };
    calls += 1;
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1', 'ratelimit-limit': '2000', 'ratelimit-remaining': '0', 'ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1) }, text: 'Retry later\n' };
    const path = req.path.replace(/^\/api\/v4/, '');
    if (path === '/user') return { json: { ...USERS[0], name: 'Rosetta Bot', username: 'rosetta-bot', id: 99, bot: false, created_at: iso(T0 - 500 * 24 * HOUR), public_email: null } };
    const listProjects = (rows) => {
      const s = sortBy(req, rows.map((d) => d.project), ['id', 'name', 'path', 'created_at', 'updated_at', 'last_activity_at'], 'created_at');
      return s.error || page(req, s.rows);
    };
    if (path === '/projects') {
      // The token's user is a member of every project but the shared one.
      const mine = req.query.get('membership') === 'true' ? data.filter((d) => !d.def.sharedWith) : data;
      return listProjects(mine);
    }
    if (path === '/groups') {
      const s = sortBy(req, GROUPS, ['name', 'path', 'id'], 'name', 'asc');
      return s.error || page(req, s.rows);
    }
    const g = /^\/groups\/([^/]+)(\/projects|\/descendant_groups)?$/.exec(path);
    if (g) {
      const ref = decodeURIComponent(g[1]);
      const group = GROUPS.find((x) => String(x.id) === ref || x.full_path === ref);
      if (!group) return notFound('Group');
      if (!g[2]) return { json: group };
      const below = (id) => GROUPS.filter((x) => x.parent_id === id).flatMap((x) => [x, ...below(x.id)]);
      if (g[2] === '/descendant_groups') {
        const s = sortBy(req, below(group.id), ['name', 'path', 'id'], 'name', 'asc');
        return s.error || page(req, s.rows);
      }
      const ids = req.query.get('include_subgroups') === 'true' ? [group.id, ...below(group.id).map((x) => x.id)] : [group.id];
      const withShared = req.query.get('with_shared') !== 'false';
      return listProjects(data.filter((d) => ids.includes(d.def.ns) || (withShared && ids.includes(d.def.sharedWith))));
    }
    const m = /^\/projects\/([^/]+)(\/.*)?$/.exec(path);
    if (!m) return notFound('');
    const ref = decodeURIComponent(m[1]);
    const d = data.find((x) => String(x.project.id) === ref || x.project.path_with_namespace === ref);
    if (!d) return notFound('Project');
    const rest = m[2] || '';
    if (rest === '') return { json: d.project };
    const updated = (rows, allowed, dflt) => {
      const filtered = since(req, rows, 'updated_after', 'updated_at');
      if (!filtered) return { status: 400, json: { error: 'updated_after is invalid' } };
      const s = sortBy(req, filtered, allowed, dflt);
      return s.error || page(req, s.rows);
    };
    if (rest === '/issues') {
      const state = req.query.get('state') || 'all';
      return updated(d.issues.filter((x) => state === 'all' || x.state === state), ['created_at', 'updated_at', 'due_date', 'priority'], 'created_at');
    }
    if (rest === '/merge_requests') {
      const state = req.query.get('state') || 'all';
      return updated(d.mrs.filter((x) => state === 'all' || x.state === state), ['created_at', 'updated_at', 'merged_at', 'title'], 'created_at');
    }
    if (rest === '/pipelines') {
      if (d.project.builds_access_level === 'disabled') return forbidden;
      return updated(d.pipelines, ['id', 'status', 'ref', 'updated_at', 'user_id'], 'id');
    }
    if (rest === '/repository/commits') {
      if (d.project.empty_repo) return notFound('Tree');
      const rows = since(req, d.commits, 'since', 'committed_date');
      if (!rows) return { status: 400, json: { error: 'since is invalid' } };
      // Newest first, without x-total and x-total-pages.
      const out = page(req, rows.slice().reverse());
      delete out.headers['x-total'];
      delete out.headers['x-total-pages'];
      out.headers.link = out.headers.link.split(', ').filter((l) => !l.endsWith('rel="last"')).join(', ');
      return out;
    }
    if (rest === '/releases') {
      const s = sortBy(req, d.releases, ['released_at', 'created_at'], 'released_at');
      return s.error || page(req, s.rows);
    }
    if (rest === '/milestones') return page(req, d.milestones.slice().sort((a, b) => (a.due_date < b.due_date ? -1 : 1)));
    if (rest === '/members/all') return page(req, d.members);
    return notFound('');
  };

  const find = (id) => data.find((d) => d.project.id === id);
  return {
    token: TOKEN,
    handler,
    reset: build,
    // studio: 3 new issues and 2 closed, a new merge request and one merged,
    // 4 new pipelines and one retried, 5 new commits, a new release; infra: a
    // new issue and a new member.
    advance: () => {
      const now = Date.now() - 10 * MIN;
      const studio = find(101);
      const infra = find(201);
      for (let k = 0; k < 3; k += 1) studio.issues.push(issue(studio.def, 261 + k, now + k * 1000));
      for (const [i, x] of [studio.issues[6], studio.issues[7]].entries()) Object.assign(x, { state: 'closed', closed_at: iso(now + 5000 + i), updated_at: iso(now + 5000 + i), closed_by: USERS[1] });
      infra.issues.push(issue(infra.def, 26, now + 6000));
      studio.mrs.push(mr(studio.def, 121, now + 7000));
      Object.assign(studio.mrs[14], { state: 'merged', merged_at: iso(now + 8000), updated_at: iso(now + 8000), merge_user: USERS[2], detailed_merge_status: 'not_open' });
      for (let k = 0; k < 4; k += 1) studio.pipelines.push(pipeline(studio.def, 151 + k, now + 9000 + k * 1000));
      Object.assign(studio.pipelines[100], { status: 'success', updated_at: iso(now + 14000) });
      for (let k = 0; k < 5; k += 1) studio.commits.push(commit(studio.def, 231 + k, now + 15000 + k * 1000));
      studio.releases.push(release(studio.def, 9, now + 21000));
      infra.members.push(member(infra.def, 6));
    },
  };
};

module.exports = { createGitlabApi };
