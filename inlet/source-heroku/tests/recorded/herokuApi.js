'use strict';
// Recorded Heroku Platform API (version 3) for the tests, written by hand in
// the shape of Heroku's Platform API reference (devcenter.heroku.com); NOT
// captured from a real account. Every name in it is made up.
//
// https://api.heroku.com with "Authorization: Bearer <api key>" and
// "Accept: application/vnd.heroku+json; version=3". Lists answer a plain array
// and take a Range header ("id ..; max=1000"); when there is more, the answer
// is 206 with a Next-Range header ("id ]<last id>..; max=1000") for the next page.
// Errors are { id, message }; one 429 on the way.

const ORIGIN = 'https://api.heroku.com';
const KEY = 'HRKU-recorded-0000-0000-000000000000';
const DAY = 86400000;
const iso = (t) => (t === null ? null : new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z'));

const createHerokuApi = () => {
  let calls = 0;
  const NOW = Math.floor(Date.now() / DAY) * DAY;
  const id = (p, k) => `${p}${String(k).padStart(4, '0')}`;
  const apps = Array.from({ length: 4 }, (_, k) => ({ id: id('app-', k), name: `acme-app-${k}`, build_stack: { name: 'heroku-24' }, region: { name: k % 2 ? 'eu' : 'us' }, space: null, team: k ? { name: 'acme' } : null, owner: { id: 'user-1' }, web_url: `https://acme-app-${k}.herokuapp.com/`, git_url: `https://git.heroku.com/acme-app-${k}.git`, maintenance: false, acm: true, slug_size: 50000000, repo_size: null, created_at: iso(NOW - 400 * DAY), released_at: iso(NOW - DAY), updated_at: iso(NOW - DAY), archived_at: null }));
  const release = (a, v, t) => ({ id: id(`rel-${a}-`, v), version: v, description: `Deploy ${v}`, status: 'succeeded', current: false, user: { id: 'user-1', email: 'dev@acme.example' }, slug: { id: `slug-${a}-${v}` }, addon_plan_names: ['heroku-postgresql:essential-0'], created_at: iso(t), updated_at: iso(t) });
  // Three releases a day: 1,101 over the last 367 days for the first app (two
  // pages), 300 over the last 100 days for the others.
  const releases = apps.map((_, a) => { const n = a ? 300 : 1101; return Array.from({ length: n }, (__, v) => release(a, v + 1, NOW - (n / 3 - 1 - Math.floor(v / 3)) * DAY + (v % 3) * 3600000)); });
  const dynos = apps.map((_, a) => Array.from({ length: 3 }, (__, k) => ({ id: id(`dyno-${a}-`, k), name: k ? `worker.${k}` : 'web.1', type: k ? 'worker' : 'web', size: 'Basic', state: 'up', command: k ? 'npm run worker' : 'npm start', release: { id: id(`rel-${a}-`, 300), version: 300 }, created_at: iso(NOW - DAY), updated_at: iso(NOW - DAY) })));
  const flat = {
    apps,
    addons: Array.from({ length: 5 }, (_, k) => ({ id: id('addon-', k), name: `postgresql-${k}`, state: 'provisioned', app: { id: apps[k % 4].id }, addon_service: { name: 'heroku-postgresql' }, plan: { name: 'heroku-postgresql:essential-0' }, billed_price: { cents: 500, contract: false, unit: 'month' }, created_at: iso(NOW - 100 * DAY), updated_at: iso(NOW - 10 * DAY) })),
    pipelines: [{ id: 'pipe-0000', name: 'acme', owner: { id: 'team-1', type: 'team' }, created_at: iso(NOW - 300 * DAY), updated_at: iso(NOW - 3 * DAY) }],
    teams: [{ id: 'team-1', name: 'acme', role: 'admin', default: true, membership_limit: 25, created_at: iso(NOW - 500 * DAY), updated_at: iso(NOW - 50 * DAY) }],
  };

  const list = (rows, range) => {
    const m = /^id (\]?)([^.]*)\.\.(?:; *max=(\d+))?$/.exec(range || 'id ..');
    if (!m) return { status: 416, json: { id: 'requested_range_not_satisfiable', message: 'Invalid range' } };
    const max = Number(m[3] || 200);
    if (max > 1000) return { status: 416, json: { id: 'requested_range_not_satisfiable', message: 'max must be at most 1000' } };
    const sorted = rows.slice().sort((x, y) => (x.id < y.id ? -1 : 1));
    const from = m[2] ? sorted.filter((r) => (m[1] ? r.id > m[2] : r.id >= m[2])) : sorted;
    const page = from.slice(0, max);
    if (from.length > max) return { status: 206, headers: { 'next-range': `id ]${page[page.length - 1].id}..; max=${max}` }, json: page };
    return { json: page };
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { id: 'unauthorized', message: 'Invalid credentials provided.' } };
    if (req.headers.accept !== 'application/vnd.heroku+json; version=3') return { status: 400, json: { id: 'bad_request', message: 'Bad Accept header' } };
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { id: 'rate_limit', message: 'Your account reached the API rate limit' } };
    if (req.path === '/account') return { json: { id: 'user-1', name: 'Dev One', email: 'dev@acme.example' } };
    const m = /^\/apps\/([^/]+)\/(releases|dynos)$/.exec(req.path);
    if (m) {
      const a = apps.findIndex((x) => x.id === m[1]);
      if (a < 0) return { status: 404, json: { id: 'not_found', message: "Couldn't find that app." } };
      return list((m[2] === 'releases' ? releases : dynos)[a], req.headers.range);
    }
    const rows = flat[req.path.slice(1)];
    if (!rows) return { status: 404, json: { id: 'not_found', message: 'Not found' } };
    return list(rows, req.headers.range);
  };

  return {
    key: KEY,
    handler,
    // A new release of the first app today.
    advance: () => { releases[0].push(release(0, 1102, NOW + 5 * 3600000)); },
  };
};

module.exports = { createHerokuApi, ORIGIN };
