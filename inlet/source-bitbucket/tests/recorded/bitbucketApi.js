'use strict';
// Recorded Bitbucket Cloud REST API 2.0 for the tests, written by hand in
// the shape of Bitbucket's own API reference; NOT captured from a real
// account.
//
// https://api.bitbucket.org/2.0, signed in with HTTP Basic (Atlassian
// account email and an API token) or a Bearer token (an access token, or an
// API token). Lists answer { size, page, pagelen, next, previous, values };
// next is a whole URL, there only while more pages follow (commits leave out
// size and page numbers and page with an opaque token). pagelen defaults to
// 10 and goes up to 100 (50 for pull requests). Filters with q
// (updated_on > 2025-01-01T00:00:00+00:00) and sort (updated_on, or
// -created_on newest first); pull requests take state more than once (OPEN
// alone when it is missing). A repository without an issue tracker answers
// 404 on its issues. Errors as { type: 'error', error: { message, detail } },
// and one 429 on the way.

const ORIGIN = 'https://api.bitbucket.org';
const WORKSPACE = 'rosetta-test';
const EMAIL = 'dev@example.com';
const API_TOKEN = 'recorded-bitbucket-api-token';
const ACCESS_TOKEN = 'recorded-bitbucket-access-token';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

// Bitbucket writes times with microseconds and +00:00.
const ts = (t) => new Date(t).toISOString().replace('Z', '000+00:00');
const fail = (status, message, detail) => ({ status, json: { type: 'error', error: { message, ...(detail ? { detail } : {}) } } });
const pad = (k, n = 4) => String(k).padStart(n, '0');
const uuid = (kind, k) => `{${kind.padEnd(8, '0').slice(0, 8)}-0000-4000-8000-${pad(k, 12)}}`;
const hash = (repo, k) => `${Buffer.from(`${repo}:${k}`).toString('hex').padEnd(40, '0').slice(0, 40)}`;
const link = (p) => ({ href: `https://bitbucket.org/${p}` });
const account = (k) => ({ display_name: `Developer ${k}`, links: { html: link(`%7B${k}%7D/`) }, type: 'user', uuid: uuid('user', k), account_id: `5b10a2844c20165700ede${pad(k, 3)}`, nickname: `dev${k}` });

// The repositories, with how many records each holds.
const REPOS = [
  { slug: 'api', issues: true, prs: 130, issueCount: 70, commits: 250, pipelines: 140, branches: 12 },
  { slug: 'web', issues: false, prs: 60, issueCount: 0, commits: 120, pipelines: 30, branches: 5 },
  { slug: 'infra', issues: true, prs: 25, issueCount: 15, commits: 40, pipelines: 0, branches: 3 },
  { slug: 'legacy', issues: true, prs: 10, issueCount: 5, commits: 20, pipelines: 0, branches: 2 },
];

const createBitbucketApi = () => {
  let data;
  let calls = 0;

  const repoRef = (slug) => ({ type: 'repository', full_name: `${WORKSPACE}/${slug}`, name: slug, uuid: uuid('repo', REPOS.findIndex((r) => r.slug === slug)), links: { html: link(`${WORKSPACE}/${slug}`) } });

  const pr = (slug, k, created, updated, state) => ({
    type: 'pullrequest',
    id: k + 1,
    title: `Change ${k} in ${slug}`,
    description: k % 4 ? `Does thing ${k}` : '',
    summary: { type: 'rendered', raw: k % 4 ? `Does thing ${k}` : '', markup: 'markdown', html: '' },
    state,
    draft: k % 17 === 0,
    author: account(k % 7),
    source: { branch: { name: `feature/${slug}-${k}` }, commit: { hash: hash(slug, 1000 + k).slice(0, 12), type: 'commit' }, repository: repoRef(slug) },
    destination: { branch: { name: 'main' }, commit: { hash: hash(slug, 2000 + k).slice(0, 12), type: 'commit' }, repository: repoRef(slug) },
    merge_commit: state === 'MERGED' ? { hash: hash(slug, 3000 + k).slice(0, 12), type: 'commit' } : null,
    comment_count: k % 6,
    task_count: k % 3 === 0 ? 1 : 0,
    close_source_branch: k % 2 === 0,
    closed_by: state === 'OPEN' ? null : account((k + 1) % 7),
    reason: state === 'DECLINED' ? 'Not needed' : '',
    created_on: ts(created),
    updated_on: ts(updated),
    links: { self: { href: `${ORIGIN}/2.0/repositories/${WORKSPACE}/${slug}/pullrequests/${k + 1}` }, html: link(`${WORKSPACE}/${slug}/pull-requests/${k + 1}`) },
  });

  const issue = (slug, k, created, updated, extra = {}) => ({
    type: 'issue',
    id: k + 1,
    repository: repoRef(slug),
    title: `Issue ${k} in ${slug}`,
    reporter: account(k % 7),
    assignee: k % 3 ? account((k + 2) % 7) : null,
    created_on: ts(created),
    updated_on: ts(updated),
    edited_on: k % 5 === 0 ? ts(updated) : null,
    state: ['new', 'open', 'resolved', 'closed'][k % 4],
    kind: ['bug', 'enhancement', 'proposal', 'task'][k % 4],
    priority: ['trivial', 'minor', 'major', 'critical', 'blocker'][k % 5],
    milestone: k % 2 ? { name: 'v1.0' } : null,
    version: null,
    component: k % 3 === 0 ? { name: 'backend' } : null,
    votes: k % 4,
    watches: 1 + (k % 3),
    content: { type: 'rendered', raw: `Steps for issue ${k}`, markup: 'markdown', html: `<p>Steps for issue ${k}</p>` },
    links: { html: link(`${WORKSPACE}/${slug}/issues/${k + 1}`) },
    ...extra,
  });

  const commit = (slug, k, at) => ({
    type: 'commit',
    hash: hash(slug, k),
    date: ts(at),
    message: `Commit ${k} in ${slug}\n`,
    author: k % 5 === 0 ? { type: 'author', raw: 'Bot <bot@example.com>' } : { type: 'author', raw: `Developer ${k % 7} <dev${k % 7}@example.com>`, user: account(k % 7) },
    parents: k === 0 ? [] : [{ hash: hash(slug, k - 1), type: 'commit' }],
    repository: repoRef(slug),
    links: { html: link(`${WORKSPACE}/${slug}/commits/${hash(slug, k)}`) },
  });

  const pipeline = (slug, k, at, running = false) => ({
    type: 'pipeline',
    uuid: uuid(`pipe${REPOS.findIndex((r) => r.slug === slug)}`, k),
    build_number: k + 1,
    creator: account(k % 7),
    repository: repoRef(slug),
    target: { type: 'pipeline_ref_target', ref_type: 'branch', ref_name: k % 4 ? 'main' : `feature/${slug}-${k}`, commit: { type: 'commit', hash: hash(slug, k) } },
    trigger: { name: k % 6 ? 'PUSH' : 'MANUAL', type: 'pipeline_trigger_push' },
    state: running ? { name: 'IN_PROGRESS', type: 'pipeline_state_in_progress', stage: { name: 'RUNNING', type: 'pipeline_state_in_progress_running' } } : { name: 'COMPLETED', type: 'pipeline_state_completed', result: { name: k % 10 === 3 ? 'FAILED' : 'SUCCESSFUL', type: k % 10 === 3 ? 'pipeline_state_completed_failed' : 'pipeline_state_completed_successful' } },
    created_on: ts(at),
    completed_on: running ? null : ts(at + (180 + k) * 1000),
    duration_in_seconds: running ? null : 180 + k,
    build_seconds_used: running ? 0 : 180 + k,
  });

  const branch = (slug, k, at) => ({
    type: 'branch',
    name: k === 0 ? 'main' : `feature/${slug}-${k}`,
    target: { type: 'commit', hash: hash(slug, k), date: ts(at), author: { type: 'author', raw: `Developer ${k % 7} <dev${k % 7}@example.com>` }, message: `Commit ${k}` },
    merge_strategies: ['merge_commit', 'squash', 'fast_forward'],
    default_merge_strategy: 'merge_commit',
    links: { html: link(`${WORKSPACE}/${slug}/branch/${k === 0 ? 'main' : `feature/${slug}-${k}`}`) },
  });

  const build = () => {
    const repositories = REPOS.map((r, i) => ({
      type: 'repository',
      uuid: uuid('repo', i),
      full_name: `${WORKSPACE}/${r.slug}`,
      name: r.slug === 'api' ? 'API' : r.slug,
      slug: r.slug,
      description: `The ${r.slug} repository`,
      is_private: i !== 1,
      fork_policy: 'no_public_forks',
      language: ['python', 'javascript', 'hcl', 'java'][i],
      size: 1000000 * (i + 1),
      scm: 'git',
      mainbranch: { type: 'branch', name: 'main' },
      project: { type: 'project', key: i < 2 ? 'APP' : 'OPS', uuid: uuid('proj', i < 2 ? 0 : 1), name: i < 2 ? 'Applications' : 'Operations' },
      owner: { type: 'team', uuid: uuid('work', 0), display_name: 'Rosetta Test', username: WORKSPACE },
      has_issues: r.issues,
      has_wiki: false,
      website: null,
      parent: i === 3 ? { type: 'repository', full_name: 'someone/legacy-original', name: 'legacy-original', uuid: uuid('fork', 1) } : undefined,
      created_on: ts(T0 - (400 - i * 10) * DAY),
      updated_on: ts(T0 + (300 + i) * DAY),
      links: { html: link(`${WORKSPACE}/${r.slug}`), self: { href: `${ORIGIN}/2.0/repositories/${WORKSPACE}/${r.slug}` } },
    }));
    const projects = [['APP', 'Applications'], ['OPS', 'Operations'], ['ARCH', 'Archive']].map(([key, name], k) => ({ type: 'project', uuid: uuid('proj', k), key, name, description: `${name} projects`, is_private: true, has_publicly_visible_repos: k === 0, owner: { type: 'team', uuid: uuid('work', 0) }, created_on: ts(T0 - (500 - k) * DAY), updated_on: ts(T0 + k * DAY), links: { html: link(`${WORKSPACE}/workspace/projects/${key}`) } }));
    const members = Array.from({ length: 7 }, (_, k) => ({ type: 'workspace_membership', user: account(k), workspace: { type: 'workspace', slug: WORKSPACE, name: 'Rosetta Test', uuid: uuid('work', 0) }, links: { self: { href: `${ORIGIN}/2.0/workspaces/${WORKSPACE}/members/${uuid('user', k)}` } } }));
    const pullrequests = {};
    const issues = {};
    const commits = {};
    const pipelines = {};
    const branches = {};
    REPOS.forEach((r, i) => {
      // Pull requests: the first 10 last changed in 2024 (before the start
      // date), then one every 2 days from January 2025.
      pullrequests[r.slug] = Array.from({ length: r.prs }, (_, k) => {
        const updated = k < 10 ? T0 - (60 - k) * DAY : T0 + (k - 10) * 2 * DAY + i * HOUR;
        return pr(r.slug, k, updated - 3 * DAY, updated, ['MERGED', 'MERGED', 'OPEN', 'DECLINED', 'MERGED', 'SUPERSEDED'][k % 6]);
      });
      issues[r.slug] = Array.from({ length: r.issueCount }, (_, k) => {
        const updated = k < 5 ? T0 - (30 - k) * DAY : T0 + (k - 5) * 3 * DAY + i * HOUR + 30 * 60 * 1000;
        return issue(r.slug, k, updated - DAY, updated);
      });
      // Commits newest first: one every 30 hours back from late 2025; the
      // oldest few are before the start date.
      const newest = T0 + 300 * DAY + i * HOUR;
      commits[r.slug] = Array.from({ length: r.commits }, (_, k) => commit(r.slug, r.commits - 1 - k, newest - k * 30 * HOUR));
      // Pipelines newest first, one every 50 hours; the newest one of api is
      // still running.
      pipelines[r.slug] = Array.from({ length: r.pipelines }, (_, k) => pipeline(r.slug, r.pipelines - 1 - k, newest - k * 50 * HOUR + 20 * 60 * 1000, r.slug === 'api' && k === 0));
      branches[r.slug] = Array.from({ length: r.branches }, (_, k) => branch(r.slug, k, newest - k * DAY));
    });
    data = { repositories, projects, members, pullrequests, issues, commits, pipelines, branches };
  };
  build();

  // Pages of a list; next keeps the query and moves the page (an opaque
  // token for commits).
  const pageOf = (req, rows, { max = 100, opaque = false } = {}) => {
    const pagelen = req.query.has('pagelen') ? Number(req.query.get('pagelen')) : 10;
    if (!(Number.isInteger(pagelen) && pagelen >= 1)) return fail(400, 'Invalid pagelen');
    const len = Math.min(pagelen, max);
    const raw = req.query.get('page');
    const pageNo = raw ? (opaque ? Number(Buffer.from(raw, 'base64').toString().replace('p', '')) : Number(raw)) : 1;
    if (!(Number.isInteger(pageNo) && pageNo >= 1)) return fail(400, 'Invalid page');
    const values = rows.slice((pageNo - 1) * len, pageNo * len);
    const out = { pagelen: len, values };
    if (!opaque) Object.assign(out, { size: rows.length, page: pageNo });
    const url = (n) => {
      const q = new URLSearchParams(req.query);
      q.set('page', opaque ? Buffer.from(`p${n}`).toString('base64') : String(n));
      return `${ORIGIN}${req.path}?${q.toString()}`;
    };
    if (pageNo * len < rows.length) out.next = url(pageNo + 1);
    if (pageNo > 1) out.previous = url(pageNo - 1);
    return { json: out };
  };

  // q: only "updated_on > <time>" (or >=) is understood here.
  const filterQ = (req, rows) => {
    const q = req.query.get('q');
    if (!q) return { rows };
    const m = /^updated_on\s*(>=|>)\s*"?([0-9T:.+\-Z]+)"?$/.exec(q.trim());
    if (!m || Number.isNaN(Date.parse(m[2]))) return { error: fail(400, 'Invalid query', `Could not parse the query: ${q}`) };
    const t = Date.parse(m[2]);
    return { rows: rows.filter((r) => (m[1] === '>' ? Date.parse(r.updated_on) > t : Date.parse(r.updated_on) >= t)) };
  };

  const sortRows = (req, rows, allowed, fallback) => {
    const sort = req.query.get('sort') || fallback;
    const field = sort.replace(/^-/, '');
    if (!allowed.includes(field)) return { error: fail(400, 'Invalid sort field', `${field} cannot be used to sort`) };
    const out = rows.slice().sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0));
    if (sort.startsWith('-')) out.reverse();
    return { rows: out };
  };

  const handler = (req) => {
    const auth = req.headers.authorization || '';
    const basicOk = auth === `Basic ${Buffer.from(`${EMAIL}:${API_TOKEN}`).toString('base64')}`;
    const bearerOk = auth === `Bearer ${ACCESS_TOKEN}` || auth === `Bearer ${API_TOKEN}`;
    if (!basicOk && !bearerOk) return fail(401, 'Unauthorized', 'Invalid credentials. With an API token, use your Atlassian account email.');
    calls += 1;
    if (calls === 5) return fail(429, 'Rate limit for this resource has been exceeded');
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    const parts = req.path.replace(/^\/2\.0\//, '').split('/');
    if (parts[0] === 'repositories' && parts[1] !== WORKSPACE) return fail(404, `No workspace with identifier '${parts[1]}'.`);
    if (parts[0] === 'workspaces' && parts[1] !== WORKSPACE) return fail(404, `No workspace with identifier '${parts[1]}'.`);
    if (parts[0] === 'repositories' && parts.length === 2) {
      const f = filterQ(req, data.repositories);
      if (f.error) return f.error;
      return pageOf(req, f.rows);
    }
    if (parts[0] === 'workspaces' && parts[2] === 'projects' && parts.length === 3) return pageOf(req, data.projects);
    if (parts[0] === 'workspaces' && parts[2] === 'members' && parts.length === 3) return pageOf(req, data.members);
    if (parts[0] !== 'repositories' || parts.length < 4) return fail(404, 'Resource not found');
    const slug = parts[2];
    const repo = REPOS.find((r) => r.slug === slug);
    if (!repo) return fail(404, 'Repository not found', `There is no repository ${WORKSPACE}/${slug}`);
    const rest = parts.slice(3).join('/');
    if (rest === 'pullrequests') {
      const states = req.query.getAll('state');
      const wanted = states.length ? states : ['OPEN'];
      const f = filterQ(req, data.pullrequests[slug].filter((p) => wanted.includes(p.state)));
      if (f.error) return f.error;
      const s = sortRows(req, f.rows, ['created_on', 'updated_on', 'id'], 'id');
      if (s.error) return s.error;
      return pageOf(req, s.rows, { max: 50 });
    }
    if (rest === 'issues') {
      if (!repo.issues) return fail(404, 'Repository has no issue tracker.');
      const f = filterQ(req, data.issues[slug]);
      if (f.error) return f.error;
      const s = sortRows(req, f.rows, ['created_on', 'updated_on', 'id', 'priority'], 'id');
      if (s.error) return s.error;
      return pageOf(req, s.rows);
    }
    if (rest === 'commits') return pageOf(req, data.commits[slug], { opaque: true });
    if (rest === 'pipelines') {
      const s = sortRows(req, data.pipelines[slug], ['created_on', 'build_number'], 'created_on');
      if (s.error) return s.error;
      return pageOf(req, s.rows);
    }
    if (rest === 'refs/branches') return pageOf(req, data.branches[slug]);
    return fail(404, 'Resource not found');
  };

  return {
    workspace: WORKSPACE,
    email: EMAIL,
    apiToken: API_TOKEN,
    accessToken: ACCESS_TOKEN,
    handler,
    reset: build,
    // A new pull request in api and one merged in web; two new issues and
    // one changed in api; three new commits in api; the running pipeline of
    // api finished and a new one; a new branch in web.
    advance: () => {
      const now = Date.now();
      data.pullrequests.api.push(pr('api', 130, now - 2 * HOUR, now - HOUR, 'OPEN'));
      const web = data.pullrequests.web.find((p) => p.id === 6);
      Object.assign(web, { state: 'MERGED', updated_on: ts(now - 30 * 60 * 1000), merge_commit: { hash: 'abcdef123456', type: 'commit' }, closed_by: account(1) });
      data.issues.api.push(issue('api', 70, now - 3 * HOUR, now - 3 * HOUR), issue('api', 71, now - 2 * HOUR, now - 2 * HOUR));
      Object.assign(data.issues.api.find((x) => x.id === 10), { state: 'resolved', updated_on: ts(now - HOUR) });
      for (let k = 0; k < 3; k += 1) data.commits.api.unshift(commit('api', 250 + k, now - (3 - k) * HOUR));
      const running = data.pipelines.api[0];
      Object.assign(running, { state: { name: 'COMPLETED', type: 'pipeline_state_completed', result: { name: 'SUCCESSFUL', type: 'pipeline_state_completed_successful' } }, completed_on: ts(Date.parse(running.created_on) + 400 * 1000), duration_in_seconds: 400, build_seconds_used: 400 });
      data.pipelines.api.unshift(pipeline('api', 140, now - HOUR));
      data.branches.web.push(branch('web', 5, now - HOUR));
    },
  };
};

module.exports = { createBitbucketApi, ORIGIN };
