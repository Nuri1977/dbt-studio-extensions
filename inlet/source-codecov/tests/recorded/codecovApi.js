'use strict';
// Recorded Codecov API (v2) for the tests, written by hand in the shape of
// Codecov's API reference (docs.codecov.com/reference); NOT captured from a
// real account. Every name in it is made up.
//
// Bearer token on https://api.codecov.io/api/v2, paths under
// /<service>/<owner>/ with a trailing slash. Lists answer { count, next,
// previous, results, total_pages } and take page and page_size. Errors are
// { detail }; one 429 on the way.

const ORIGIN = 'https://api.codecov.io';
const TOKEN = 'cc-token-123';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createCodecovApi = () => {
  let calls = 0;
  const T0 = Date.now() - 20 * 24 * HOUR;
  const totals = (c) => ({ files: 10, lines: 1000, hits: c * 10, misses: 1000 - c * 10, partials: 0, coverage: c });
  const author = { service: 'github', username: 'pat', name: 'Pat Doe' };
  const repos = ['api', 'web'].map((name, k) => ({ name, private: k === 0, active: true, activated: true, language: 'javascript', branch: 'main', updatestamp: iso(T0), author, totals: totals(80 + k) }));
  const commits = { api: [], web: [] };
  const addCommit = (r) => commits[r].unshift({ commitid: `${r}${commits[r].length}`, message: 'Change', timestamp: iso(T0 + commits[r].length * HOUR), branch: 'main', ci_passed: true, state: 'complete', parent: null, author, totals: totals(75) });
  for (let k = 0; k < 250; k += 1) addCommit('api');
  for (let k = 0; k < 4; k += 1) addCommit('web');
  const pulls = { api: [{ pullid: 7, title: 'Add tests', state: 'open', ci_passed: true, updatestamp: iso(T0), author, base_totals: totals(70), head_totals: totals(72) }], web: [] };
  const branches = { api: [{ name: 'main', updatestamp: iso(T0) }, { name: 'dev', updatestamp: iso(T0) }], web: [{ name: 'main', updatestamp: iso(T0) }] };
  const users = [{ service: 'github', username: 'pat', name: 'Pat Doe', email: 'pat@example.com', activated: true, is_admin: true }];
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { detail: 'Invalid token.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { detail: 'Request was throttled.' } };
    const page = Number(req.query.get('page') || 1);
    const size = Math.min(Number(req.query.get('page_size') || 20), 100);
    const out = (list) => { const next = page * size < list.length ? `${ORIGIN}${req.path}?page=${page + 1}&page_size=${size}` : null; return { json: { count: list.length, next, previous: null, results: list.slice((page - 1) * size, page * size), total_pages: Math.ceil(list.length / size) } }; };
    if (req.path === '/api/v2/github/acme/repos/') return out(repos);
    if (req.path === '/api/v2/github/acme/users/') return out(users);
    const m = /^\/api\/v2\/github\/acme\/repos\/(\w+)\/(commits|pulls|branches)\/$/.exec(req.path);
    if (m && commits[m[1]]) return out({ commits, pulls, branches }[m[2]][m[1]]);
    return { status: 404, json: { detail: 'Not found.' } };
  };
  return { token: TOKEN, handler, advance: () => addCommit('web') };
};

module.exports = { createCodecovApi, ORIGIN };
