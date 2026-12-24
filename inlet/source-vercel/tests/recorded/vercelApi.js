'use strict';
// Recorded Vercel REST API for the tests, written by hand from Vercel's REST
// API reference (vercel.com/docs/rest-api), in the shape it documents. NOT
// captured from a real account: every record here is sample data made up for
// the tests.
//
// https://api.vercel.com, signed in with a Bearer token; a wrong token answers
// 403 { error: { code: 'forbidden', message: 'Not authorized', invalidToken:
// true } }. Team resources take teamId= (or slug=). Lists (teams, projects,
// deployments, domains, aliases, team members) take limit (at most 100) and
// until (a timestamp in milliseconds), answer newest first with
// { <list>, pagination: { count, next, prev } }, and the next page is asked
// for with until=pagination.next (null on the last page). Deployments take
// since= (created after). Project environment variables (GET
// /v10/projects/{id}/env) answer { envs } with values left out for encrypted
// ones. Webhooks (GET /v1/webhooks) are a plain list. One 429 on the way.

const ORIGIN = 'https://api.vercel.com';
const TOKEN = 'recordedVercelToken0a1b2c3d4e5f6g7h';
const TEAM = 'team_r3c0rd3dT3am000000000000';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2024-06-01T00:00:00Z');

const createVercelApi = () => {
  const NOW = Date.now();
  // Deployments: one every 3 hours, the newest 30 minutes before today's UTC
  // midnight, 120 days, so counts from a day's start do not change with the
  // time of day.
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  let calls = 0;
  const project = (k) => ({
    id: `prj_${String(k).padStart(20, '0')}`,
    name: `site-${k}`,
    accountId: TEAM,
    framework: ['nextjs', 'vite', 'astro', null][k % 4],
    nodeVersion: '22.x',
    rootDirectory: k % 3 ? null : 'apps/web',
    buildCommand: null,
    outputDirectory: null,
    serverlessFunctionRegion: 'fra1',
    link: k % 5 === 4 ? undefined : { type: 'github', repo: `site-${k}`, org: 'example-org', productionBranch: 'main', repoId: 1000 + k },
    live: false,
    latestDeployments: [{ id: `dpl_p${k}`, createdAt: T0 }],
    targets: { production: { id: `dpl_p${k}` } },
    createdAt: T0 + k * DAY,
    updatedAt: T0 + 100 * DAY + k * HOUR,
  });
  const deployment = (k, created, projectIndex = k % 25) => ({
    uid: `dpl_${String(k).padStart(24, '0')}`,
    name: `site-${projectIndex}`,
    url: `site-${projectIndex}-${k.toString(36)}-example-org.vercel.app`,
    projectId: `prj_${String(projectIndex).padStart(20, '0')}`,
    created,
    createdAt: created,
    buildingAt: created + 5000,
    ready: k % 17 === 0 ? undefined : created + 60000,
    state: k % 17 === 0 ? 'ERROR' : 'READY',
    readyState: k % 17 === 0 ? 'ERROR' : 'READY',
    readySubstate: k % 7 === 0 ? 'PROMOTED' : undefined,
    type: 'LAMBDAS',
    target: k % 7 === 0 ? 'production' : null,
    source: k % 3 ? 'git' : 'cli',
    creator: { uid: `usr${k % 4}`, email: `dev${k % 4}@example.com`, username: `dev${k % 4}` },
    inspectorUrl: `https://vercel.com/example-org/site-${projectIndex}/${k.toString(36)}`,
    isRollbackCandidate: k % 7 === 0,
    meta: k % 3 ? { githubCommitRef: 'main', githubCommitSha: `sha${k}` } : {},
  });
  const data = {
    projects: Array.from({ length: 25 }, (_, k) => project(k)),
    deployments: Array.from({ length: 960 }, (_, k) => deployment(k, MIDNIGHT - 30 * MINUTE - (959 - k) * 3 * HOUR)),
    members: Array.from({ length: 14 }, (_, k) => ({ uid: `usr${k}`, email: `dev${k}@example.com`, username: `dev${k}`, name: `Dev ${k}`, role: ['OWNER', 'MEMBER', 'DEVELOPER', 'VIEWER'][k % 4], confirmed: k !== 13, joinedFrom: { origin: k % 2 ? 'github' : 'link' }, github: { login: `dev${k}` }, accessedAt: NOW - k * HOUR, createdAt: T0 + k * DAY })),
  };
  const teams = [{ id: TEAM, slug: 'example-org', name: 'Example Org', avatar: null, createdAt: T0, updatedAt: T0 + DAY, membership: { role: 'OWNER', confirmed: true, createdAt: T0 } }, { id: 'team_other000000000000000000', slug: 'side-project', name: 'Side project', avatar: null, createdAt: T0 + 9 * DAY, updatedAt: T0 + 9 * DAY, membership: { role: 'MEMBER', confirmed: true, createdAt: T0 + 9 * DAY } }];
  const domains = Array.from({ length: 30 }, (_, k) => ({ id: `dom_${k}`, name: `example-${k}.com`, serviceType: k % 3 ? 'external' : 'zeit.world', verified: k % 9 !== 8, nameservers: ['ns1.vercel-dns.com', 'ns2.vercel-dns.com'], intendedNameservers: ['ns1.vercel-dns.com', 'ns2.vercel-dns.com'], renew: k % 3 === 0, creator: { id: 'usr0', email: 'dev0@example.com', username: 'dev0' }, boughtAt: k % 3 ? null : T0 + k * DAY, expiresAt: k % 3 ? null : T0 + 365 * DAY + k * DAY, createdAt: T0 + k * DAY }));
  const aliases = Array.from({ length: 140 }, (_, k) => ({ uid: `als_${k}`, alias: `site-${k % 25}${k > 24 ? `-${k}` : ''}.vercel.app`, deploymentId: `dpl_${String(959 - k).padStart(24, '0')}`, projectId: `prj_${String(k % 25).padStart(20, '0')}`, creator: { uid: 'usr1', email: 'dev1@example.com', username: 'dev1' }, createdAt: T0 + k * HOUR, updatedAt: T0 + k * HOUR }));
  const webhooks = [{ id: 'hook_1', url: 'https://hooks.example.com/vercel', events: ['deployment.created', 'deployment.succeeded'], projectIds: [], ownerId: TEAM, createdAt: T0, updatedAt: T0, secret: 'never-read' }];
  const envs = (k) => [
    { id: `env_${k}_0`, key: 'NEXT_PUBLIC_API_URL', value: 'https://api.example.com', type: 'plain', target: ['production', 'preview'], createdAt: T0, updatedAt: T0, createdBy: 'usr0' },
    { id: `env_${k}_1`, key: 'DATABASE_URL', type: 'encrypted', target: ['production'], createdAt: T0, updatedAt: T0 + DAY, createdBy: 'usr0', updatedBy: 'usr1' },
    { id: `env_${k}_2`, key: 'STRIPE_SECRET', type: 'sensitive', target: ['production'], gitBranch: null, createdAt: T0, updatedAt: T0, comment: 'live key' },
  ];

  const page = (req, rows, key, time = 'createdAt') => {
    const limit = Number(req.query.get('limit') || 20);
    if (!(limit >= 1 && limit <= 100)) return { status: 400, json: { error: { code: 'bad_request', message: 'Invalid limit' } } };
    const until = req.query.get('until') ? Number(req.query.get('until')) : Infinity;
    const since = req.query.get('since') ? Number(req.query.get('since')) : -Infinity;
    const all = rows.filter((r) => r[time] < until && r[time] > since).sort((a, b) => b[time] - a[time]);
    const out = all.slice(0, limit);
    const more = all.length > limit;
    return { json: { [key]: out, pagination: { count: out.length, next: more ? out[out.length - 1][time] : null, prev: out.length ? out[0][time] : null } } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 403, json: { error: { code: 'forbidden', message: 'Not authorized', invalidToken: true } } };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '0', 'x-ratelimit-remaining': '0' }, json: { error: { code: 'rate_limited', message: 'Rate limit exceeded' } } };
    if (req.method !== 'GET') return { status: 405, json: { error: { code: 'method_not_allowed', message: 'Method not allowed' } } };
    const p = req.path;
    const team = req.query.get('teamId');
    const teamOk = team === TEAM || req.query.get('slug') === 'example-org';
    if (p === '/v2/user') return { json: { user: { id: 'usr0', email: 'dev0@example.com', name: 'Dev 0', username: 'dev0', defaultTeamId: TEAM, version: 'northstar', createdAt: T0 - 300 * DAY, softBlock: null, billing: null, resourceConfig: { concurrentBuilds: 1 } } } };
    if (p === '/v2/teams') return page(req, teams, 'teams');
    if (!teamOk && p !== '/v1/webhooks' && !p.startsWith('/v3/teams/')) return { json: p === '/v10/projects' ? { projects: [], pagination: { count: 0, next: null, prev: null } } : { [p.split('/')[2]]: [], pagination: { count: 0, next: null, prev: null } } };
    if (p === '/v10/projects') return page(req, data.projects, 'projects', 'updatedAt');
    if (p === '/v7/deployments') return page(req, data.deployments, 'deployments', 'created');
    if (p === '/v5/domains') return page(req, domains, 'domains');
    if (p === '/v4/aliases') return page(req, aliases, 'aliases');
    if (p === '/v1/webhooks') return { json: teamOk ? webhooks : [] };
    let m;
    if ((m = /^\/v10\/projects\/([^/]+)\/env$/.exec(p))) {
      const k = data.projects.findIndex((x) => x.id === m[1]);
      if (k < 0) return { status: 404, json: { error: { code: 'not_found', message: 'Project not found' } } };
      return { json: { envs: envs(k) } };
    }
    if ((m = /^\/v3\/teams\/([^/]+)\/members$/.exec(p))) {
      if (m[1] !== TEAM) return { status: 403, json: { error: { code: 'forbidden', message: 'Not authorized' } } };
      return page(req, data.members, 'members');
    }
    return { status: 404, json: { error: { code: 'not_found', message: 'Not found' } } };
  };

  return {
    token: TOKEN,
    team: TEAM,
    origin: ORIGIN,
    handler,
    // A new project, three new deployments after the saved cursor, a new team
    // member; a project renamed.
    advance: () => {
      data.projects.push(project(25));
      data.projects[3] = { ...data.projects[3], name: 'site-3-renamed', updatedAt: NOW };
      for (let j = 0; j < 3; j += 1) data.deployments.push(deployment(1000 + j, MIDNIGHT - (20 - j * 5) * MINUTE, 25));
      data.members.push({ ...data.members[1], uid: 'usr14', email: 'dev14@example.com', username: 'dev14', name: 'Dev 14', createdAt: NOW - MINUTE });
    },
  };
};

module.exports = { createVercelApi, ORIGIN };
