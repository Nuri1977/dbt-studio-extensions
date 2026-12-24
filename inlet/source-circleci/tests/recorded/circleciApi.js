'use strict';
// Recorded CircleCI API v2 for the tests, written by hand from CircleCI's own
// API reference (circleci.com/docs/api/v2), in the shape it documents. NOT
// captured from a real account: every record here is sample data made up for
// the tests.
//
// https://circleci.com/api/v2, signed in with the Circle-Token header; a
// wrong or missing token answers 401 { message }. Lists answer
// { items, next_page_token } and take page-token; next_page_token is null on
// the last page. Pipelines of a project come newest first, 20 to a page, with
// no filter on time; workflows per pipeline (GET /pipeline/{id}/workflow),
// jobs per workflow (GET /workflow/{id}/job). GET /project/{slug} answers the
// project (404 { message: "Project not found" } for one the token cannot
// see), GET /me the user, GET /me/collaborations a plain list. Contexts by
// owner-id; context environment variables and project environment variables
// carry names, never values. Insights: GET /insights/{slug}/workflows with
// reporting-window and all-branches. One 429 on the way, with Retry-After.

const ORIGIN = 'https://circleci.com';
const TOKEN = 'CCIPAT_recorded-sample-token-not-real';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ORG_ID = 'b1c2d3e4-0000-4000-8000-000000000001';

const iso = (t) => new Date(t).toISOString();
const pad = (k, n) => String(k).padStart(n, '0');
const uuid = (prefix, k) => `${prefix}-0000-4000-8000-${pad(k, 12)}`;
const notFound = (what) => ({ status: 404, json: { message: `${what} not found` } });
const unauthorized = () => ({ status: 401, json: { message: 'You must log in first.' } });

const createCircleciApi = () => {
  let calls = 0;
  let limited = false;
  const NOW = Date.now();
  // Midnight UTC 40 to 41 days back: pipelines are laid out from there, so
  // the counts do not change with the time of day.
  const DAY0 = Math.floor((NOW - 40 * DAY) / DAY) * DAY;

  const PROJECTS = {
    'gh/acme/api': { id: 'a0000000-0000-4000-8000-000000000001', name: 'api', count: 150, first: DAY0 - 10 * DAY, every: 6 * HOUR },
    'gh/acme/web': { id: 'a0000000-0000-4000-8000-000000000002', name: 'web', count: 50, first: DAY0 - 5 * DAY, every: 18 * HOUR },
  };
  let seq = 0;
  const pipelines = {};
  const workflows = {};
  const jobs = {};

  let jobSeq = 0;
  const addJobs = (w, t) => {
    const base = jobSeq;
    const names = w.name === 'deploy' ? [['hold', 'approval'], ['deploy', 'build']] : [['build', 'build'], ['test', 'build'], ['lint', 'build']];
    jobs[w.id] = names.map(([name, type], i) => ({
      dependencies: i === 0 ? [] : [uuid('c0000000', base + i - 1)],
      job_number: type === 'approval' ? undefined : base + i,
      id: uuid('c0000000', base + i),
      started_at: type === 'approval' ? null : iso(t + (i + 1) * MINUTE),
      name,
      project_slug: w.project_slug,
      status: w.status === 'running' && i === names.length - 1 ? 'running' : w.status === 'on_hold' && type === 'approval' ? 'on_hold' : w.status === 'on_hold' ? 'blocked' : w.status === 'failed' && name === 'test' ? 'failed' : 'success',
      type,
      stopped_at: w.status === 'running' && i === names.length - 1 ? null : type === 'approval' ? null : iso(t + (i + 2) * MINUTE),
      ...(type === 'approval' ? { approval_request_id: uuid('d0000000', base) } : {}),
    }));
    jobSeq += names.length;
  };

  const addPipeline = (slug, number, t, { running = false } = {}) => {
    seq += 1;
    const p = PROJECTS[slug];
    const pipeline = {
      id: uuid('e0000000', seq),
      errors: [],
      project_slug: slug,
      updated_at: iso(t + 2 * MINUTE),
      number,
      trigger_parameters: { git: { checkout_sha: `sha${pad(seq, 6)}` } },
      state: 'created',
      created_at: iso(t),
      trigger: { received_at: iso(t - 5000), type: number % 10 === 0 ? 'scheduled_pipeline' : 'webhook', actor: { login: `dev${number % 7}`, avatar_url: null } },
      vcs: {
        provider_name: 'GitHub',
        target_repository_url: `https://github.com/acme/${p.name}`,
        origin_repository_url: `https://github.com/acme/${p.name}`,
        revision: `${pad(seq, 8)}aaaabbbbccccddddeeeeffff00001111`,
        ...(number % 25 === 0 ? { tag: `v1.${number}` } : { branch: number % 4 === 0 ? `feature-${number}` : 'main' }),
        commit: { subject: `Change ${number}`, body: '' },
        ...(number % 4 === 0 ? { review_id: String(number), review_url: `https://github.com/acme/${p.name}/pull/${number}` } : {}),
      },
      warnings: [],
    };
    pipelines[slug].unshift(pipeline); // newest first
    const ws = [{ name: 'build-test' }];
    if (number % 3 === 0) ws.push({ name: 'deploy' });
    workflows[pipeline.id] = ws.map((w, i) => {
      const status = running && i === 0 ? 'running' : w.name === 'deploy' && number % 9 === 0 ? 'on_hold' : number % 11 === 0 && i === 0 ? 'failed' : 'success';
      const wf = {
        pipeline_id: pipeline.id,
        canceled_by: undefined,
        id: uuid('f0000000', seq * 10 + i),
        name: w.name,
        project_slug: slug,
        errored_by: undefined,
        tag: undefined,
        status,
        started_by: uuid('70000000', number % 7),
        pipeline_number: number,
        created_at: iso(t + 30000 + i * 1000),
        stopped_at: status === 'running' || status === 'on_hold' ? null : iso(t + 10 * MINUTE),
      };
      addJobs(wf, t);
      return wf;
    });
    return pipeline;
  };

  for (const [slug, p] of Object.entries(PROJECTS)) {
    pipelines[slug] = [];
    for (let k = 0; k < p.count; k += 1) addPipeline(slug, k + 1, p.first + k * p.every, { running: slug === 'gh/acme/web' && k === p.count - 1 });
  }

  const contexts = [
    { id: uuid('90000000', 1), name: 'aws-prod', created_at: iso(DAY0 - 300 * DAY) },
    { id: uuid('90000000', 2), name: 'docker-hub', created_at: iso(DAY0 - 200 * DAY) },
    { id: uuid('90000000', 3), name: 'slack', created_at: iso(DAY0 - 100 * DAY) },
  ];
  const contextVars = {
    [contexts[0].id]: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_REGION'],
    [contexts[1].id]: ['DOCKER_USER', 'DOCKER_PASS'],
    [contexts[2].id]: ['SLACK_WEBHOOK'],
  };
  const envvars = {
    'gh/acme/api': [{ name: 'DATABASE_URL', value: 'xxxx/db', created_at: iso(DAY0 - 50 * DAY) }, { name: 'NPM_TOKEN', value: 'xxxxabcd', created_at: iso(DAY0 - 40 * DAY) }],
    'gh/acme/web': [{ name: 'SENTRY_DSN', value: 'xxxx1234', created_at: null }],
  };
  const schedules = {
    'gh/acme/api': [{
      id: uuid('60000000', 1), name: 'nightly', description: 'Nightly build', 'project-slug': 'gh/acme/api', created_at: iso(DAY0 - 90 * DAY), updated_at: iso(DAY0 - 30 * DAY),
      timetable: { 'per-hour': 1, 'hours-of-day': [2], 'days-of-week': ['MON', 'TUE', 'WED', 'THU', 'FRI'] }, parameters: { branch: 'main' }, actor: { id: uuid('70000000', 1), login: 'dev1', name: 'Dev One' },
    }],
    'gh/acme/web': [],
  };
  const insight = (slug, name, runs) => ({
    project_id: PROJECTS[slug].id,
    name,
    window_start: iso(DAY0),
    window_end: iso(NOW - HOUR),
    metrics: { total_runs: runs, successful_runs: runs - 7, failed_runs: 7, success_rate: (runs - 7) / runs, throughput: runs / 90, mttr: 3400, total_recoveries: 5, total_credits_used: runs * 42, duration_metrics: { min: 61, mean: 380, median: 350, p95: 900, max: 1500, standard_deviation: 120.5 } },
  });

  const page = (list, req, size = 20) => {
    const token = req.query.get('page-token');
    const offset = token ? Number(Buffer.from(token, 'base64url').toString().replace('o:', '')) : 0;
    if (!Number.isFinite(offset)) return { status: 400, json: { message: 'Invalid page-token' } };
    const items = list.slice(offset, offset + size);
    const more = offset + size < list.length;
    return { json: { items, next_page_token: more ? Buffer.from(`o:${offset + size}`).toString('base64url') : null } };
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers['circle-token'] !== TOKEN) return unauthorized();
    if (calls === 9) {
      limited = true;
      return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Rate limit exceeded' } };
    }
    const p = decodeURIComponent(req.path).replace(/^\/api\/v2/, '');
    if (p === '/me') return { json: { id: uuid('70000000', 1), login: 'dev1', name: 'Dev One', avatar_url: 'https://avatars.example.com/dev1' } };
    if (p === '/me/collaborations') return { json: [{ 'vcs-type': 'github', name: 'acme', avatar_url: 'https://avatars.example.com/acme', id: ORG_ID, slug: 'gh/acme' }, { 'vcs-type': 'circleci', name: 'acme-labs', avatar_url: null, id: uuid('b1c2d3e4', 2), slug: 'circleci/b1c2d3e4-0000-4000-8000-000000000002' }] };
    let m = /^\/project\/(gh\/acme\/[a-z]+)(\/.*)?$/.exec(p);
    if (m) {
      const slug = m[1];
      const proj = PROJECTS[slug];
      if (!proj) return notFound('Project');
      const rest = m[2] || '';
      if (!rest) return { json: { slug, name: proj.name, id: proj.id, organization_name: 'acme', organization_slug: 'gh/acme', organization_id: ORG_ID, vcs_info: { vcs_url: `https://github.com/acme/${proj.name}`, provider: 'GitHub', default_branch: 'main' } } };
      if (rest === '/pipeline') return page(pipelines[slug], req);
      if (rest === '/envvar') return page(envvars[slug], req);
      if (rest === '/schedule') return page(schedules[slug], req);
      return notFound('Resource');
    }
    m = /^\/pipeline\/([^/]+)\/workflow$/.exec(p);
    if (m) return workflows[m[1]] ? page(workflows[m[1]], req) : notFound('Pipeline');
    m = /^\/workflow\/([^/]+)\/job$/.exec(p);
    if (m) return jobs[m[1]] ? page(jobs[m[1]], req) : notFound('Workflow');
    if (p === '/context') {
      if (req.query.get('owner-id') !== ORG_ID) return { json: { items: [], next_page_token: null } };
      return page(contexts, req, 2);
    }
    m = /^\/context\/([^/]+)\/environment-variable$/.exec(p);
    if (m) return contextVars[m[1]] ? page(contextVars[m[1]].map((variable, i) => ({ variable, created_at: iso(DAY0 - (60 - i) * DAY), updated_at: iso(DAY0 - (10 - i) * DAY), context_id: m[1] })), req) : notFound('Context');
    m = /^\/insights\/(gh\/acme\/[a-z]+)\/workflows$/.exec(p);
    if (m) {
      if (!PROJECTS[m[1]]) return notFound('Project');
      const windows = ['last-24-hours', 'last-7-days', 'last-30-days', 'last-60-days', 'last-90-days'];
      if (req.query.has('reporting-window') && !windows.includes(req.query.get('reporting-window'))) return { status: 400, json: { message: 'Invalid reporting-window' } };
      return page([insight(m[1], 'build-test', 140), insight(m[1], 'deploy', 47)], req);
    }
    return notFound('Route');
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    day0: DAY0,
    handler,
    rateLimited: () => limited,
    pipelines: () => pipelines,
    workflows: () => workflows,
    // Two new pipelines on api and one on web (each with its workflows and
    // jobs), and the web workflow that was running has finished.
    advance: () => {
      const now = Date.now();
      addPipeline('gh/acme/api', 151, now - 50 * MINUTE);
      addPipeline('gh/acme/api', 152, now - 20 * MINUTE);
      addPipeline('gh/acme/web', 51, now - 30 * MINUTE);
      const lastWeb = pipelines['gh/acme/web'].find((x) => x.number === 50);
      for (const w of workflows[lastWeb.id]) {
        w.status = 'success';
        w.stopped_at = iso(Date.parse(w.created_at) + 15 * MINUTE);
        for (const j of jobs[w.id]) if (j.status === 'running') Object.assign(j, { status: 'success', stopped_at: w.stopped_at });
      }
    },
  };
};

module.exports = { createCircleciApi, ORIGIN, ORG_ID };
