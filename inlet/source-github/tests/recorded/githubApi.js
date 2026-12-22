'use strict';
// Recorded GitHub REST API for the tests: two repositories with issues (pull
// requests show up in the issues list too, with a pull_request key, as the
// API does), pull requests, issue comments, commits and releases in the shape
// of GitHub's REST reference (version 2026-03-10: assignees only, no singular
// assignee, no merge_commit_sha), served the way the endpoints answer: page
// and per_page with a Link header, since filters, sort and direction, a
// bearer token, /user, and one secondary rate limit answer (403 with
// Retry-After). Not captured from a real account.

const TOKEN = 'github_pat_recorded0000000000000000000000';
const ORIGIN = 'https://api.github.com';
const REPOS = ['rosetta/studio', 'rosetta/docs'];
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const user = (i) => ({ login: `dev${i}`, id: 9000 + i, node_id: `U_${i}`, type: 'User', site_admin: false, html_url: `https://github.com/dev${i}` });

const createGithubApi = () => {
  let data;
  let calls = 0;
  let nextId = 1;
  const build = () => {
    data = {};
    REPOS.forEach((full, r) => {
      const [owner, name] = full.split('/');
      const issues = [];
      const pulls = [];
      // 300 numbers per repository: every fifth is a pull request.
      for (let n = 1; n <= 300; n += 1) {
        const created = T0 + (n * 40 + r * 7) * HOUR;
        const updated = created + (n % 9) * HOUR;
        const base = {
          id: 100000 * (r + 1) + n, node_id: `I_${r}_${n}`, number: n, title: `${n % 5 ? 'Issue' : 'Change'} ${n} in ${name}`, user: user(n % 12), labels: n % 4 ? [{ id: 1, name: 'bug', color: 'd73a4a' }] : [{ id: 2, name: 'docs', color: '0075ca' }, { id: 3, name: 'good first issue', color: '7057ff' }],
          state: n % 3 ? 'closed' : 'open', locked: false, assignees: n % 2 ? [user(1)] : [], milestone: n % 10 === 0 ? { id: 7, number: 1, title: 'v2.0' } : null, comments: n % 4, created_at: iso(created), updated_at: iso(updated), closed_at: n % 3 ? iso(updated) : null,
          author_association: n % 12 === 1 ? 'OWNER' : 'CONTRIBUTOR', body: `Details for ${n}.`, reactions: { total_count: n % 6, '+1': n % 6 }, html_url: `https://github.com/${full}/${n % 5 ? 'issues' : 'pull'}/${n}`, repository_url: `${ORIGIN}/repos/${full}`,
        };
        if (n % 5) issues.push({ ...base, state_reason: n % 3 ? 'completed' : null });
        else {
          issues.push({ ...base, draft: false, pull_request: { url: `${ORIGIN}/repos/${full}/pulls/${n}`, html_url: base.html_url, merged_at: n % 3 ? iso(updated) : null } });
          pulls.push({ ...base, url: `${ORIGIN}/repos/${full}/pulls/${n}`, draft: n % 25 === 0, requested_reviewers: [user(2)], head: { ref: `feature-${n}`, sha: `h${n}`.padEnd(40, '0'), label: `${owner}:feature-${n}` }, base: { ref: 'main', sha: 'b'.padEnd(40, '0'), label: `${owner}:main` }, merged_at: n % 3 ? iso(updated) : null });
        }
      }
      const comments = Array.from({ length: 400 }, (_, k) => {
        const n = 1 + (k % 300);
        const created = T0 + (n * 40 + 2 + Math.floor(k / 300)) * HOUR;
        return { id: 500000 * (r + 1) + k, node_id: `IC_${r}_${k}`, url: `${ORIGIN}/repos/${full}/issues/comments/${500000 * (r + 1) + k}`, html_url: `https://github.com/${full}/issues/${n}#issuecomment-${k}`, issue_url: `${ORIGIN}/repos/${full}/issues/${n}`, body: `Comment ${k}`, user: user(k % 12), created_at: iso(created), updated_at: iso(created + (k % 3) * HOUR), author_association: 'CONTRIBUTOR', reactions: { total_count: k % 2 } };
      });
      const commit = (k, at) => ({ sha: `${r}c${k}`.padEnd(40, 'a'), node_id: `C_${r}_${k}`, commit: { author: { name: `Dev ${k % 12}`, email: `dev${k % 12}@example.com`, date: iso(at - 600000) }, committer: { name: 'GitHub', email: 'noreply@github.com', date: iso(at) }, message: `Change ${k}`, tree: { sha: 't'.padEnd(40, '0') }, comment_count: 0, verification: { verified: k % 2 === 0, reason: k % 2 ? 'unsigned' : 'valid' } }, author: user(k % 12), committer: { login: 'web-flow', id: 19864447 }, parents: [{ sha: `${r}c${k - 1}`.padEnd(40, 'a') }], html_url: `https://github.com/${full}/commit/${r}c${k}` });
      const commits = Array.from({ length: 250 }, (_, k) => commit(k + 1, T0 + (k + 1) * 50 * HOUR + r * HOUR));
      const releases = Array.from({ length: 12 }, (_, k) => ({ id: 700000 * (r + 1) + k, node_id: `RE_${r}_${k}`, tag_name: `v1.${k}.0`, target_commitish: 'main', name: `1.${k}`, body: `Release 1.${k}`, draft: false, prerelease: k === 11, author: user(1), assets: k % 2 ? [{ id: k, name: `studio-1.${k}.zip`, size: 1000 }] : [], created_at: iso(T0 + k * 1000 * HOUR), published_at: iso(T0 + k * 1000 * HOUR + HOUR), html_url: `https://github.com/${full}/releases/tag/v1.${k}.0` }));
      const repo = { id: 1000 + r, node_id: `R_${r}`, name, full_name: full, owner: { login: owner, id: 77, type: 'Organization' }, private: r === 1, visibility: r === 1 ? 'private' : 'public', description: `The ${name} repository`, fork: false, archived: false, disabled: false, is_template: false, html_url: `https://github.com/${full}`, homepage: null, default_branch: 'main', language: r ? 'Markdown' : 'TypeScript', topics: r ? [] : ['dbt', 'sql'], license: { key: 'mit', spdx_id: 'MIT', name: 'MIT License' }, stargazers_count: 120 - r * 100, watchers_count: 120 - r * 100, forks_count: 12, open_issues_count: 100, size: 2048, has_issues: true, has_wiki: false, created_at: '2024-03-01T09:00:00Z', updated_at: '2026-11-30T10:00:00Z', pushed_at: '2026-12-01T10:00:00Z', squash_merge_commit_title: 'PR_TITLE' };
      data[full] = { repo, issues, pulls, comments, commits, releases, commit, nextCommit: 251 };
    });
    nextId = 1;
  };
  build();

  const page = (req, rows) => {
    const per = Math.min(Number(req.query.get('per_page') || 30), 100);
    const p = Number(req.query.get('page') || 1);
    const slice = rows.slice((p - 1) * per, p * per);
    const headers = {};
    if (p * per < rows.length) {
      const q = new URLSearchParams(req.query);
      q.set('page', String(p + 1));
      headers.link = `<${ORIGIN}${req.path}?${q}>; rel="next", <${ORIGIN}${req.path}?page=${Math.ceil(rows.length / per)}>; rel="last"`;
    }
    return { json: slice, headers };
  };
  const byTime = (key, dir) => (a, b) => (dir === 'desc' ? -1 : 1) * (Date.parse(key(a)) - Date.parse(key(b)) || a.id - b.id);

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Bad credentials', documentation_url: 'https://docs.github.com/rest', status: '401' } };
    calls += 1;
    if (calls === 6) return { status: 403, headers: { 'retry-after': '1' }, json: { message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.', documentation_url: 'https://docs.github.com/rest/overview/rate-limits-for-the-rest-api' } };
    if (req.path === '/user') return { json: { ...user(1), name: 'Dev One' } };
    const m = /^\/repos\/([^/]+\/[^/]+)(\/[a-z/]+)?$/.exec(req.path);
    const repo = m && data[m[1]];
    if (!repo) return { status: 404, json: { message: 'Not Found', documentation_url: 'https://docs.github.com/rest', status: '404' } };
    const since = req.query.get('since') ? Date.parse(req.query.get('since')) : -Infinity;
    switch (m[2] || '') {
      case '':
        return { json: repo.repo };
      case '/issues': {
        if (req.query.get('state') !== 'all') return { json: [] };
        const rows = repo.issues.filter((i) => Date.parse(i.updated_at) >= since).sort(byTime((i) => i[req.query.get('sort') === 'updated' ? 'updated_at' : 'created_at'], req.query.get('direction') || 'desc'));
        return page(req, rows);
      }
      case '/pulls': {
        if (req.query.get('state') !== 'all') return { json: [] };
        return page(req, repo.pulls.slice().sort(byTime((i) => i[req.query.get('sort') === 'updated' ? 'updated_at' : 'created_at'], req.query.get('direction') || 'desc')));
      }
      case '/issues/comments': {
        const rows = repo.comments.filter((c) => Date.parse(c.updated_at) >= since).sort(byTime((c) => c[req.query.get('sort') === 'updated' ? 'updated_at' : 'created_at'], req.query.get('direction') || 'desc'));
        return page(req, rows);
      }
      case '/commits':
        return page(req, repo.commits.filter((c) => Date.parse(c.commit.committer.date) >= since).sort((a, b) => Date.parse(b.commit.committer.date) - Date.parse(a.commit.committer.date)));
      case '/releases':
        return page(req, repo.releases.slice().reverse());
      default:
        return { status: 404, json: { message: 'Not Found' } };
    }
  };

  return {
    token: TOKEN,
    repos: REPOS,
    handler,
    reset: build,
    // On rosetta/studio only: 3 new issues, 2 issues and 1 pull request
    // changed, 5 new comments, 4 new commits, all a few minutes ago.
    advance: () => {
      const d = data['rosetta/studio'];
      const now = Date.now() - 5 * 60 * 1000;
      for (let k = 1; k <= 3; k += 1) {
        const n = 300 + k;
        d.issues.push({ ...d.issues[0], id: 100000 + n, node_id: `I_0_${n}`, number: n, title: `Issue ${n} in studio`, state: 'open', state_reason: null, closed_at: null, created_at: iso(now + k * 1000), updated_at: iso(now + k * 1000), html_url: `https://github.com/rosetta/studio/issues/${n}` });
      }
      for (const n of [7, 8]) Object.assign(d.issues.find((i) => i.number === n), { state: 'closed', state_reason: 'not_planned', updated_at: iso(now + 5000), closed_at: iso(now + 5000) });
      const pr = d.pulls.find((p) => p.number === 15);
      Object.assign(pr, { title: 'Change 15, reviewed', updated_at: iso(now + 6000) });
      Object.assign(d.issues.find((i) => i.number === 15), { title: pr.title, updated_at: pr.updated_at });
      for (let k = 0; k < 5; k += 1) d.comments.push({ ...d.comments[0], id: 590000 + k, node_id: `IC_new_${k}`, issue_url: `${ORIGIN}/repos/rosetta/studio/issues/301`, body: `New comment ${k}`, created_at: iso(now + 7000 + k), updated_at: iso(now + 7000 + k) });
      for (let k = 0; k < 4; k += 1) d.commits.push(d.commit(d.nextCommit + k, now + 8000 + k * 1000));
      d.nextCommit += 4;
      nextId += 1;
    },
  };
};

module.exports = { createGithubApi, TOKEN, REPOS };
